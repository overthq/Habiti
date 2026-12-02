import prisma from '../config/prisma';
import { PayoutStatus } from '../generated/prisma/client';
import { getPayoutById, getProcessingPayouts } from '../core/data/transactions';
import { verifyTransfer } from '../core/logic/payments';
import { rootLogger } from '../services/logger';

const DRY_RUN = process.argv.includes('--dry-run');
const MIN_AGE_MS = 10 * 60 * 1000;
const STUCK_AGE_MS = 24 * 60 * 60 * 1000;

async function reconcilePayouts() {
	const payouts = await getProcessingPayouts(
		prisma,
		new Date(Date.now() - MIN_AGE_MS)
	);

	let resolved = 0;

	for (const payout of payouts) {
		const context = {
			payoutId: payout.id,
			storeId: payout.storeId,
			createdAt: payout.createdAt
		};

		if (DRY_RUN) {
			rootLogger.info(context, 'reconcile_payouts.would_verify');
			continue;
		}

		let transferStatus: string | undefined;

		try {
			const transfer = await verifyTransfer({ var: { prisma } } as never, {
				transferId: payout.id
			});
			transferStatus = transfer.status;
		} catch (error) {
			rootLogger.error(
				{ ...context, err: error },
				'reconcile_payouts.verify_failed'
			);
		}

		const current = await getPayoutById(prisma, payout.id);

		if (current?.status !== PayoutStatus.Processing) {
			resolved++;
			rootLogger.info(
				{ ...context, transferStatus, status: current?.status },
				'reconcile_payouts.resolved'
			);
		} else if (Date.now() - payout.createdAt.getTime() > STUCK_AGE_MS) {
			// A missing transfer is not failed automatically: the wrong Paystack
			// key also answers 404, and would refund payouts that were sent.
			rootLogger.error(
				{ ...context, transferStatus },
				'reconcile_payouts.stuck'
			);
		}
	}

	rootLogger.info(
		{ found: payouts.length, resolved, dryRun: DRY_RUN },
		'reconcile_payouts.complete'
	);
}

reconcilePayouts()
	.catch(error => {
		rootLogger.error({ err: error }, 'reconcile_payouts.failed');
		process.exit(1);
	})
	.finally(() => {
		prisma.$disconnect();
	});
