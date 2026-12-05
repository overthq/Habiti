import {
	AccountKind,
	LedgerReason,
	RefundReason,
	RefundStatus
} from '../../generated/prisma/client';
import type { PrismaClient, TransactionClient } from '../../config/prisma';
import { moveMoney } from './ledger';

interface RecordUnappliedPaymentInput {
	orderId: string;
	userId: string;
	reference: string;
	amount: number;
	reason: RefundReason;
	webhookEventId?: string | null | undefined;
}

const DESCRIPTIONS: Record<RefundReason, string> = {
	[RefundReason.OrderCancelled]: 'Paid after the order was cancelled',
	[RefundReason.AmountMismatch]: 'Paid an amount the order did not ask for',
	[RefundReason.DuplicatePayment]: 'Paid for an order that was already paid'
};

// Owes a payment that could not be applied to its order back to the shopper.
// Returns null when the payment was already recorded.
export const recordUnappliedPayment = async (
	tx: TransactionClient,
	input: RecordUnappliedPaymentInput
) => {
	const existing = await tx.refund.findUnique({
		where: { transactionReference: input.reference },
		select: { id: true }
	});

	if (existing) return null;

	const refund = await tx.refund.create({
		data: {
			orderId: input.orderId,
			transactionReference: input.reference,
			amount: BigInt(input.amount),
			reason: input.reason
		}
	});

	await moveMoney(tx, {
		key: `refund:${input.reference}:owed`,
		reason: LedgerReason.OrderPaid,
		amount: refund.amount,
		from: { kind: AccountKind.PlatformCash },
		to: { kind: AccountKind.CustomerCredit, userId: input.userId },
		description: DESCRIPTIONS[input.reason],
		orderId: input.orderId,
		refundId: refund.id,
		webhookEventId: input.webhookEventId
	});

	return refund;
};

export const getRefundByReference = (
	prisma: PrismaClient | TransactionClient,
	reference: string
) =>
	prisma.refund.findUnique({
		where: { transactionReference: reference },
		include: { order: { select: { userId: true } } }
	});

export const markRefundRequested = (prisma: PrismaClient, id: string) =>
	prisma.refund.updateMany({
		where: { id, status: RefundStatus.Pending },
		data: { status: RefundStatus.Requested }
	});

export const markRefundProcessed = async (
	tx: TransactionClient,
	refund: NonNullable<Awaited<ReturnType<typeof getRefundByReference>>>
) => {
	await tx.refund.update({
		where: { id: refund.id },
		data: { status: RefundStatus.Processed, failureReason: null }
	});

	await moveMoney(tx, {
		key: `refund:${refund.transactionReference}:paid`,
		reason: LedgerReason.RefundIssued,
		amount: refund.amount,
		from: { kind: AccountKind.CustomerCredit, userId: refund.order.userId },
		to: { kind: AccountKind.PlatformCash },
		description: 'Refunded to the original payment method',
		orderId: refund.orderId,
		refundId: refund.id
	});
};

export const markRefundFailed = (
	prisma: PrismaClient,
	id: string,
	reason: string
) =>
	prisma.refund.updateMany({
		where: { id, status: { not: RefundStatus.Processed } },
		data: { status: RefundStatus.Failed, failureReason: reason }
	});

export const getUnrequestedRefunds = (prisma: PrismaClient, before: Date) =>
	prisma.refund.findMany({
		where: { status: RefundStatus.Pending, createdAt: { lt: before } },
		orderBy: { createdAt: 'asc' },
		take: 100
	});
