import '../config/sentry';

import * as Sentry from '@sentry/bun';

import prisma from '../config/prisma';
import {
	getReplayableWebhookEvents,
	PAYSTACK_WEBHOOK_PROVIDER
} from '../core/data/webhookEvents';
import {
	retryPaystackWebhookEvents,
	retryRefundRequests
} from '../core/logic/payments';
import { rootLogger } from '../services/logger';
import { getServices } from '../dependencies';

const DRY_RUN = process.argv.includes('--dry-run');
const FORCE = process.argv.includes('--force');

async function replayWebhooks() {
	if (DRY_RUN) {
		const events = await getReplayableWebhookEvents(
			prisma,
			PAYSTACK_WEBHOOK_PROVIDER
		);

		console.table(
			events.map(
				({ id, eventType, status, attempts, nextAttemptAt, error }) => ({
					id,
					eventType,
					status,
					attempts,
					nextAttemptAt,
					error
				})
			)
		);

		return;
	}

	// The handlers reach for a Hono context, but only for prisma, the logger
	// and the notification service.
	const c = {
		var: { prisma, logger: rootLogger, services: getServices() }
	} as never;

	await retryPaystackWebhookEvents(c, { force: FORCE });
	await retryRefundRequests(c);
}

replayWebhooks()
	.catch(err => {
		rootLogger.error({ err }, 'replay_webhooks.errored');
		Sentry.captureException(err);
		process.exitCode = 1;
	})
	.finally(async () => {
		await Sentry.flush(2_000);
		await prisma.$disconnect();
	});
