import '../config/sentry';

import * as Sentry from '@sentry/bun';
import type { Context } from 'hono';

import prisma from '../config/prisma';
import * as AuthLogic from '../core/logic/auth';
import * as OrderLogic from '../core/logic/orders';
import * as PaymentLogic from '../core/logic/payments';
import * as TransactionLogic from '../core/logic/transactions';
import * as UserLogic from '../core/logic/users';
import { getServices } from '../dependencies';
import { rootLogger } from '../services/logger';
import type { AppEnv } from '../types/hono';

interface Job {
	// Render runs each job on this schedule (render.yaml), and Sentry Crons
	// alerts when a run is missed or fails.
	schedule: string;
	run: (c: Context<AppEnv>, args: string[]) => Promise<unknown>;
}

export const jobs: Record<string, Job> = {
	'replay-webhooks': {
		schedule: '* * * * *',
		run: async (c, args) => {
			await PaymentLogic.retryPaystackWebhookEvents(c, {
				force: args.includes('--force')
			});
			await PaymentLogic.retryRefundRequests(c);
		}
	},
	'expire-pending-payments': {
		schedule: '*/5 * * * *',
		run: OrderLogic.expirePendingPayments
	},
	'reconcile-payouts': {
		schedule: '*/10 * * * *',
		run: TransactionLogic.reconcilePayouts
	},
	'complete-stale-pickups': {
		schedule: '0 * * * *',
		run: OrderLogic.completeStalePickups
	},
	prune: {
		schedule: '0 1 * * *',
		run: async c => {
			await AuthLogic.pruneSessions(c);
			await UserLogic.pruneAnonymousUsers(c);
		}
	}
};

if (import.meta.main) {
	const [name = '', ...args] = process.argv.slice(2);
	const job = jobs[name];

	if (!job) {
		console.error(
			`Usage: bun run job <${Object.keys(jobs).join(' | ')}> [--force]`
		);
		process.exit(1);
	}

	const logger = rootLogger.child({ job: name });
	// The logic reaches for a Hono context, but only for these.
	const c = {
		var: { prisma, logger, services: getServices() }
	} as unknown as Context<AppEnv>;

	try {
		await Sentry.withMonitor(name, () => job.run(c, args), {
			schedule: { type: 'crontab', value: job.schedule },
			timezone: 'Etc/UTC',
			checkinMargin: 5,
			maxRuntime: 30
		});
	} catch (error) {
		logger.error({ err: error }, 'job.failed');
		Sentry.captureException(error, { tags: { job: name } });
		process.exitCode = 1;
	} finally {
		await Sentry.flush(2_000);
		await prisma.$disconnect();
	}
}
