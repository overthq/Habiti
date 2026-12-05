import type { Context } from 'hono';
import * as Sentry from '@sentry/bun';

import * as PaymentLogic from './payments';
import * as PayoutAccountLogic from './payoutAccounts';
import * as TransactionData from '../data/transactions';
import * as StoreData from '../data/stores';

import { TransactionFilters } from '../data/transactions';
import type { AppEnv } from '../../types/hono';
import { track } from '../analytics';
import { PayoutStatus, TransactionStatus } from '../../generated/prisma/client';
import { LogicError } from './errors';
import { assertStoreScope, requireUser } from './permissions';
import { runSerializable } from '../../utils/prisma';

export const getStoreTransactions = async (
	c: Context<AppEnv>,
	storeId: string,
	filters?: TransactionFilters
) => {
	assertStoreScope(c, storeId);

	return TransactionData.getTransactionsByStoreId(
		c.var.prisma,
		storeId,
		filters
	);
};

export const getTransactionById = async (
	c: Context<AppEnv>,
	transactionId: string
) => {
	const transaction = await TransactionData.getTransactionById(
		c.var.prisma,
		transactionId
	);

	if (!transaction) {
		throw new LogicError('NotFound');
	}

	assertStoreScope(c, transaction.storeId);

	return transaction;
};

export const getStoreBalance = async (c: Context<AppEnv>, storeId: string) => {
	assertStoreScope(c, storeId);

	const store = await c.var.prisma.store.findUnique({
		where: { id: storeId },
		select: {
			realizedRevenue: true,
			unrealizedRevenue: true,
			paidOut: true,
			pendingPayouts: true
		}
	});

	if (!store) {
		throw new LogicError('StoreNotFound');
	}

	const realizedRevenue = Number(store.realizedRevenue);
	const paidOut = Number(store.paidOut);
	const pendingPayouts = Number(store.pendingPayouts);

	return {
		realizedRevenue,
		unrealizedRevenue: Number(store.unrealizedRevenue),
		paidOut,
		pendingPayouts,
		available: TransactionData.computeAvailableBalance({
			realizedRevenue,
			paidOut,
			pendingPayouts
		})
	};
};

interface CreatePayoutTransactionInput {
	amount: number;
	payoutAccountId?: string | undefined;
}

export const createPayoutTransaction = async (
	c: Context<AppEnv>,
	input: CreatePayoutTransactionInput
) => {
	const { amount, payoutAccountId } = input;

	const { storeId, userId } = assertStoreScope(c);

	if (amount <= 0) {
		throw new LogicError('InvalidInput');
	}

	const store = await StoreData.getStoreByIdWithManagers(c.var.prisma, storeId);

	if (!store) {
		throw new LogicError('StoreNotFound');
	}

	const payoutAccount = await PayoutAccountLogic.resolvePayoutAccount(
		c,
		storeId,
		payoutAccountId
	);

	const recipientRef = payoutAccount.recipientRef;

	const { payout, availableForPayout } = await runSerializable(
		c.var.prisma,
		async tx => {
			const lockedStore = await StoreData.lockStoreBalance(tx, storeId);

			if (!lockedStore) {
				throw new LogicError('StoreNotFound');
			}

			const available = TransactionData.computeAvailableBalance({
				realizedRevenue: Number(lockedStore.realizedRevenue),
				paidOut: Number(lockedStore.paidOut),
				pendingPayouts: Number(lockedStore.pendingPayouts)
			});

			if (amount > available) {
				throw new LogicError('InsufficientFunds');
			}

			const created = await TransactionData.createPayout(tx, {
				storeId,
				amount: BigInt(amount),
				payoutAccountId: payoutAccount.id
			});

			return { payout: created, availableForPayout: available };
		}
	);

	try {
		await PaymentLogic.payAccount(c, {
			amount: amount.toString(),
			reference: payout.id,
			recipient: recipientRef,
			metadata: { transactionId: payout.id }
		});
	} catch (error) {
		const axiosError = error as {
			response?: {
				status?: number;
				data?: { status?: unknown; message?: unknown; code?: unknown };
			};
			code?: string;
			message?: string;
		};

		const context = {
			storeId,
			transactionId: payout.id,
			amount,
			recipient: recipientRef,
			paystackStatus: axiosError.response?.status,
			errorCode: axiosError.code,
			errorMessage: axiosError.message
		};

		const httpStatus = axiosError.response?.status ?? 0;
		const body = axiosError.response?.data;

		// A complaint about the reference can mean an earlier attempt got through.
		const rejected =
			httpStatus >= 400 &&
			httpStatus < 500 &&
			httpStatus !== 408 &&
			body?.status === false &&
			!/reference/i.test(`${body.code ?? ''} ${body.message ?? ''}`);

		c.var.logger.error(
			{ ...context },
			rejected ? 'payout.payAccount_failed' : 'payout.payAccount_unconfirmed'
		);

		Sentry.captureException(error, {
			tags: { feature: 'payout', storeId },
			extra: context
		});

		// Unless Paystack rejected it, the transfer may still go through. The money
		// stays pending until a webhook or `reconcile-payouts` settles it.
		if (rejected) {
			try {
				await TransactionData.markTransferFailed(c.var.prisma, payout.id, {
					failureReason: axiosError.message ?? 'Payout request failed'
				});
			} catch (reversalError) {
				c.var.logger.error(
					{ ...context, err: reversalError },
					'payout.reversal_failed'
				);

				Sentry.captureException(reversalError, {
					tags: { feature: 'payout', storeId, phase: 'reversal' },
					extra: context
				});
			}

			throw new LogicError('PayoutFailed');
		}
	}

	track(c, 'payout_created', storeId, {
		storeId,
		amount,
		transactionId: payout.id,
		storeName: store.name,
		payoutAccountId: payoutAccount.id,
		availableBeforePayout: availableForPayout
	});

	return (
		(await TransactionData.getPayoutTransaction(c.var.prisma, payout.id)) ??
		payout
	);
};

interface UpdatePayoutTransactionStatusInput {
	transactionId: string;
	status: TransactionStatus;
}

export const updatePayoutTransactionStatus = async (
	c: Context<AppEnv>,
	input: UpdatePayoutTransactionStatusInput
) => {
	requireUser(c);

	const updated = await TransactionData.adminUpdatePayoutTransaction(
		c.var.prisma,
		input.transactionId,
		input.status
	);

	track(c, 'payout_transaction_updated', updated.storeId, {
		transactionId: input.transactionId,
		status: input.status,
		storeId: updated.storeId
	});

	return (
		(await TransactionData.getPayoutTransaction(c.var.prisma, updated.id)) ??
		updated
	);
};

// Paystack usually reports a transfer within minutes; one still unresolved
// after a day needs a person.
const PAYOUT_SETTLE_MINUTES = 10;
const PAYOUT_STUCK_HOURS = 24;

export const reconcilePayouts = async (c: Context<AppEnv>) => {
	const payouts = await TransactionData.getProcessingPayouts(
		c.var.prisma,
		new Date(Date.now() - PAYOUT_SETTLE_MINUTES * 60_000)
	);

	let resolved = 0;

	for (const payout of payouts) {
		const context = {
			payoutId: payout.id,
			storeId: payout.storeId,
			createdAt: payout.createdAt
		};

		let transferStatus: string | undefined;

		try {
			const transfer = await PaymentLogic.verifyTransfer(c, {
				transferId: payout.id
			});
			transferStatus = transfer.status;
		} catch (error) {
			c.var.logger.error({ ...context, err: error }, 'payouts.verify_failed');
		}

		const current = await TransactionData.getPayoutById(
			c.var.prisma,
			payout.id
		);

		if (current?.status !== PayoutStatus.Processing) {
			resolved++;
		} else if (
			Date.now() - payout.createdAt.getTime() >
			PAYOUT_STUCK_HOURS * 60 * 60_000
		) {
			// A missing transfer is not failed automatically: the wrong Paystack
			// key also answers 404, and would refund payouts that were sent.
			c.var.logger.error({ ...context, transferStatus }, 'payouts.stuck');
			Sentry.captureMessage('Payout stuck in Processing', {
				level: 'error',
				tags: { feature: 'payout', storeId: payout.storeId },
				extra: { ...context, transferStatus }
			});
		}
	}

	c.var.logger.info({ found: payouts.length, resolved }, 'payouts.reconciled');
};
