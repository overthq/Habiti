import type { Context } from 'hono';
import * as Sentry from '@sentry/bun';

import {
	OrderStatus,
	PayoutStatus,
	PushTokenType,
	RefundReason,
	type Refund
} from '../../generated/prisma/client';
import { env } from '../../config/env';

import * as CardData from '../data/cards';
import * as OrderData from '../data/orders';
import * as TransactionData from '../data/transactions';
import * as PushTokenData from '../data/pushTokens';
import * as RefundData from '../data/refunds';
import {
	claimRetryableWebhookEvents,
	deriveExternalId,
	markWebhookEventFailed,
	markWebhookEventProcessed,
	PAYSTACK_WEBHOOK_PROVIDER,
	recordWebhookEvent,
	WEBHOOK_MAX_ATTEMPTS
} from '../data/webhookEvents';

import { NotificationType } from '../notifications';

import * as Paystack from '../../lib/paystack';

import {
	ChargeEventSchema,
	RefundEventSchema,
	TransferFailurePayload,
	TransferReversedPayload,
	TransferSuccessPayload,
	type ChargeEvent
} from '../payments/validation';

import type { AppEnv } from '../../types/hono';
import { pollUntil } from '../../utils/poll';
import { runSerializable } from '../../utils/prisma';
import { rootLogger } from '../../services/logger';
import { tracer } from '../../services/tracer';
import type { ApprovePaymentBody } from '../validations/rest';

export const approvePayment = async (
	c: Context<AppEnv>,
	body: ApprovePaymentBody
) => {
	const { transfers } = body.data;

	return runSerializable(c.var.prisma, async tx => {
		const rows: Awaited<ReturnType<typeof tx.payout.findUnique>>[] = [];

		for (const transfer of transfers) {
			const row = await tx.payout.findUnique({
				where: { id: transfer.reference }
			});

			if (
				!row ||
				row.status !== PayoutStatus.Processing ||
				Number(row.amount) !== transfer.amount
			) {
				return null;
			}

			rows.push(row);
		}

		return rows;
	});
};

// --- Card charge processing ---

// --- Order transitions ---

export const transitionOrderToPending = async (
	c: Context<AppEnv>,
	orderId: string,
	charge: ChargeEvent,
	webhookEventId?: string | null
) => {
	const context = {
		orderId,
		amount: charge.amount,
		currency: charge.currency,
		reference: charge.reference
	};

	// The ledger is in naira, so a payment in another currency needs a person.
	if (charge.currency && charge.currency !== 'NGN') {
		c.var.logger.error(context, 'payment.unexpected_currency');
		Sentry.captureMessage('Paystack charge in an unexpected currency', {
			level: 'error',
			tags: { feature: 'payments' },
			extra: context
		});
		return;
	}

	const result = await runSerializable(c.var.prisma, async tx => {
		const order = await OrderData.getOrderById(tx, orderId, false);

		if (!order) return null;

		const { paymentReference } = await tx.order.findUniqueOrThrow({
			where: { id: order.id },
			select: { paymentReference: true }
		});

		const reason =
			order.status === OrderStatus.Cancelled
				? RefundReason.OrderCancelled
				: charge.amount !==
					  order.total + order.transactionFee + order.serviceFee
					? RefundReason.AmountMismatch
					: paymentReference && paymentReference !== charge.reference
						? RefundReason.DuplicatePayment
						: null;

		if (reason) {
			const refund =
				charge.reference && charge.amount
					? await RefundData.recordUnappliedPayment(tx, {
							orderId: order.id,
							userId: order.userId,
							reference: charge.reference,
							amount: charge.amount,
							reason,
							webhookEventId
						})
					: null;

			return { order, reason, refund };
		}

		// Recorded for any paid order, not just one that was PaymentPending:
		// replaying a charge is how an order that advanced without its payment
		// gets repaired.
		const payment = await OrderData.recordOrderPayment(
			tx,
			order,
			webhookEventId
		);

		if (order.status === OrderStatus.PaymentPending || payment) {
			await tx.order.update({
				where: { id: order.id },
				data: {
					...(order.status === OrderStatus.PaymentPending && {
						status: OrderStatus.Pending
					}),
					...(payment &&
						charge.reference && { paymentReference: charge.reference })
				}
			});
		}

		return { order, reason: null, refund: null };
	});

	if (!result) {
		c.var.logger.warn({ orderId }, 'order_not_found_for_charge');
		return;
	}

	const { order, reason, refund } = result;

	if (reason) {
		c.var.logger.warn({ ...context, reason }, 'payment.unapplied');

		if (!refund) {
			if (!charge.reference || !charge.amount) {
				Sentry.captureMessage('Paystack charge could not be refunded', {
					level: 'error',
					tags: { feature: 'payments' },
					extra: { ...context, reason }
				});
			}
			return;
		}

		await requestRefund(c, refund);

		const tokens = await c.var.prisma.userPushToken.findMany({
			where: { userId: order.userId, type: PushTokenType.Shopper },
			select: { token: true }
		});

		if (tokens.length > 0) {
			c.var.services.notifications.queueNotification({
				type: NotificationType.PaymentRefunded,
				data: {
					orderId: order.id,
					storeName: order.store.name,
					amount: Number(refund.amount),
					reason
				},
				recipientTokens: tokens.map(({ token }) => token)
			});
		}

		return;
	}

	if (order.status !== OrderStatus.PaymentPending) {
		c.var.logger.warn(
			{ orderId: order.id, status: order.status },
			'order_not_in_payment_pending'
		);

		return;
	}

	const pushTokens = await PushTokenData.getStorePushTokens(
		c.var.prisma,
		order.storeId
	);

	if (pushTokens.length > 0) {
		c.var.services.notifications.queueNotification({
			type: NotificationType.NewOrder,
			data: {
				orderId: order.id,
				customerName: order.user.name,
				amount: order.total
			},
			recipientTokens: pushTokens
		});
	}
};

enum PaystackWebhookEvent {
	ChargeSuccess = 'charge.success',
	TransferSuccess = 'transfer.success',
	TransferFailed = 'transfer.failed',
	TransferReversed = 'transfer.reversed',
	// A shopper's checkout transfer, not a merchant payout.
	BankTransferRejected = 'bank.transfer.rejected',
	RefundProcessed = 'refund.processed',
	RefundFailed = 'refund.failed',
	RefundNeedsAttention = 'refund.needs-attention'
}

const PAYSTACK_SUPPORTED_WEBHOOK_EVENTS = [
	PaystackWebhookEvent.ChargeSuccess,
	PaystackWebhookEvent.TransferSuccess,
	PaystackWebhookEvent.TransferFailed,
	PaystackWebhookEvent.TransferReversed,
	PaystackWebhookEvent.BankTransferRejected,
	PaystackWebhookEvent.RefundProcessed,
	PaystackWebhookEvent.RefundFailed,
	PaystackWebhookEvent.RefundNeedsAttention
];

export const handlePaystackWebhookEvent = async (
	c: Context<AppEnv>,
	event: string,
	data: any,
	webhookEventId?: string | null
) =>
	tracer.startSpan(
		'paystack.webhook',
		async () => {
			c.var.logger.info({ event }, 'paystack.webhook.received');

			if (
				!PAYSTACK_SUPPORTED_WEBHOOK_EVENTS.includes(
					event as PaystackWebhookEvent
				)
			) {
				c.var.logger.warn({ event }, 'paystack.webhook.unsupported');
				return;
			}

			if (event === PaystackWebhookEvent.ChargeSuccess) {
				await handleChargeSuccess(
					c,
					ChargeEventSchema.parse(data),
					webhookEventId
				);
			} else if (event === PaystackWebhookEvent.TransferSuccess) {
				await handleTransferSuccess(c, data, webhookEventId);
			} else if (event === PaystackWebhookEvent.TransferFailed) {
				await handleTransferFailure(c, data, webhookEventId);
			} else if (event === PaystackWebhookEvent.TransferReversed) {
				await handleTransferReversed(c, data, webhookEventId);
			} else if (event === PaystackWebhookEvent.BankTransferRejected) {
				await handleTransferRejection(c, ChargeEventSchema.parse(data));
			} else {
				await handleRefundEvent(c, event as PaystackWebhookEvent, data);
			}
		},
		{ event }
	);

// TODO: We should validate the data input, but I'm worried that Paystack might
// update the schema without warning.

export const handleChargeSuccess = async (
	c: Context<AppEnv>,
	charge: ChargeEvent,
	webhookEventId?: string | null
) => {
	if (charge.orderId) {
		await transitionOrderToPending(c, charge.orderId, charge, webhookEventId);
	} else {
		c.var.logger.warn(
			{ reference: charge.reference },
			'charge.success_without_order'
		);
	}

	if (charge.orderId && charge.card) {
		const order = await c.var.prisma.order.findUnique({
			where: { id: charge.orderId },
			select: { userId: true }
		});

		if (order) {
			await CardData.storeCard(c.var.prisma, order.userId, charge.card);
		}
	}

	return true;
};

const handleTransferRejection = async (
	c: Context<AppEnv>,
	rejection: ChargeEvent
) => {
	c.var.logger.warn(
		{
			orderId: rejection.orderId,
			reference: rejection.reference,
			amount: rejection.amount,
			reason: rejection.reason
		},
		'payment.transfer_rejected'
	);

	if (!rejection.orderId) return;

	const order = await OrderData.getOrderById(
		c.var.prisma,
		rejection.orderId,
		false
	);

	// Paystack refunds the transfer and checkout can still take the right
	// amount, so leave the order for a later charge or the expiry script.
	if (order?.status !== OrderStatus.PaymentPending) return;

	const tokens = await c.var.prisma.userPushToken.findMany({
		where: { userId: order.userId, type: PushTokenType.Shopper }
	});

	if (tokens.length > 0) {
		c.var.services.notifications.queueNotification({
			type: NotificationType.PaymentRejected,
			data: { orderId: order.id },
			recipientTokens: tokens.map(token => token.token)
		});
	}
};

const handleTransferSuccess = async (
	c: Context<AppEnv>,
	data: TransferSuccessPayload,
	webhookEventId?: string | null
) => {
	if (data.reason !== 'Payout') {
		c.var.logger.warn(
			{ reason: data.reason, reference: data.reference },
			'paystack.non_payout_transfer'
		);
	} else {
		await TransactionData.markTransferSuccessful(
			c.var.prisma,
			data.reference,
			webhookEventId
		);

		const payout = await TransactionData.getPayoutById(
			c.var.prisma,
			data.reference
		);

		if (payout) {
			const pushTokens = await PushTokenData.getStorePushTokens(
				c.var.prisma,
				payout.storeId
			);

			if (pushTokens.length > 0) {
				// The notification links to the dashboard's transaction screen,
				// which needs the transaction's id, not the payout's.
				const transaction = await TransactionData.getPayoutTransaction(
					c.var.prisma,
					payout.id
				);

				c.var.services.notifications.queueNotification({
					type: NotificationType.PayoutConfirmed,
					data: {
						amount: Number(payout.amount),
						...(transaction ? { transactionId: transaction.id } : {})
					},
					recipientTokens: pushTokens
				});
			}
		}
	}
};

const handleTransferFailure = async (
	ctx: Context<AppEnv>,
	data: TransferFailurePayload,
	webhookEventId?: string | null
) => {
	if (data.reason !== 'Payout') {
		ctx.var.logger.warn(
			{ reason: data.reason, reference: data.reference },
			'paystack.non_payout_transfer'
		);
	} else {
		await TransactionData.markTransferFailed(ctx.var.prisma, data.reference, {
			failureReason: 'Paystack reported transfer failure',
			webhookEventId
		});
	}
};

export const handleTransferReversed = async (
	ctx: Context<AppEnv>,
	data: TransferReversedPayload,
	webhookEventId?: string | null
) => {
	await TransactionData.markTransferFailed(ctx.var.prisma, data.reference, {
		failureReason: 'Paystack reported transfer reversal',
		webhookEventId,
		allowSettled: true
	});
};

export const verifyTransaction = async (
	c: Context<AppEnv>,
	reference: string
) => {
	const { data, status } = await Paystack.verifyTransaction(reference);

	if (status === true && data.status === 'success') {
		return await handleChargeSuccess(c, ChargeEventSchema.parse(data));
	}
};

const TERMINAL_TRANSFER_FAILURE_STATUSES = new Set([
	'failed',
	'reversed',
	'abandoned',
	'rejected',
	'blocked'
]);

export const verifyTransfer = async (
	c: Context<AppEnv>,
	{ transferId }: { transferId: string }
) => {
	const { data, status } = await Paystack.verifyTransfer(transferId);

	if (status !== true) {
		return data;
	}

	if (data.status === 'success') {
		await TransactionData.markTransferSuccessful(c.var.prisma, transferId);

		return data;
	}

	if (TERMINAL_TRANSFER_FAILURE_STATUSES.has(data.status)) {
		await TransactionData.markTransferFailed(c.var.prisma, transferId, {
			failureReason: `Paystack transfer status: ${data.status}`
		});

		return data;
	}

	// Non-terminal statuses (pending, otp, etc.): leave the request Processing.
	return data;
};

export const chargeAuthorization = async (
	c: Context<AppEnv>,
	options: Paystack.ChargeAuthorizationOptions
) => {
	const data = await Paystack.chargeAuthorization(options);

	if (env.NODE_ENV !== 'production') {
		pollUntil(() => verifyTransaction(c, data.data.reference), {
			intervalMs: 5_000,
			maxAttempts: 12
		});
	}

	return data;
};

interface InitialChargeOptions {
	email: string;
	amount: number;
	orderId: string | undefined;
}

export const initialCharge = async (
	c: Context<AppEnv>,
	options: InitialChargeOptions
) => {
	const data = await Paystack.initializeTransaction({
		email: options.email,
		amount: options.amount,
		...(options.orderId && { metadata: { orderId: options.orderId } })
	});

	if (env.NODE_ENV !== 'production') {
		pollUntil(() => verifyTransaction(c, data.data.reference), {
			intervalMs: 5_000,
			maxAttempts: 24
		});
	}

	return data;
};

export const payAccount = async (
	c: Context<AppEnv>,
	options: Paystack.TransferOptions
) => {
	const data = await Paystack.transfer(options);

	if (env.NODE_ENV !== 'production') {
		pollUntil(
			async () => {
				const verifyResult = await verifyTransfer(c, {
					transferId: data.data.reference
				});

				return verifyResult.status === 'success';
			},
			{ intervalMs: 5_000, maxAttempts: 24 }
		).catch(error => {
			rootLogger.error(
				{ err: error, reference: data.data.reference },
				'payAccount.verifyTransfer_poll_failed'
			);
		});
	}

	return data;
};

interface ClaimWebhookEventInput {
	rawBody: string;
	eventType: string;
	externalRef?: string | number | undefined;
	payload: unknown;
}

export const claimPaystackWebhookEvent = async (
	c: Context<AppEnv>,
	input: ClaimWebhookEventInput
) => {
	const externalId = deriveExternalId(input.rawBody, input.externalRef);

	const claim = await recordWebhookEvent(c.var.prisma, {
		provider: PAYSTACK_WEBHOOK_PROVIDER,
		eventType: input.eventType,
		externalId,
		payload: input.payload
	});

	return { ...claim, externalId };
};

interface ProcessWebhookEventInput {
	claimId: string;
	event: string;
	data: unknown;
	externalId: string;
}

// Never throws: the response has already gone out by the time this runs, so
// a failure is recorded on the event for `retryPaystackWebhookEvents`.
export const processPaystackWebhookEvent = async (
	c: Context<AppEnv>,
	input: ProcessWebhookEventInput
): Promise<{ ok: true } | { ok: false; error: unknown }> => {
	const { claimId, event, data, externalId } = input;

	try {
		await handlePaystackWebhookEvent(c, event, data, claimId);
		await markWebhookEventProcessed(c.var.prisma, claimId);

		return { ok: true };
	} catch (error) {
		c.var.logger.error(
			{ err: error, event, externalId },
			'paystack.webhook.processing_failed'
		);

		try {
			await markWebhookEventFailed(c.var.prisma, claimId, error);
		} catch (markError) {
			c.var.logger.error(
				{ err: markError, event, externalId },
				'paystack.webhook.mark_failed_errored'
			);
		}

		return { ok: false, error };
	}
};

// A refund Paystack could not take stays Pending for `retryRefundRequests`.
const requestRefund = async (c: Context<AppEnv>, refund: Refund) => {
	try {
		await Paystack.createRefund({
			transaction: refund.transactionReference,
			amount: Number(refund.amount)
		});
		await RefundData.markRefundRequested(c.var.prisma, refund.id);
	} catch (error) {
		c.var.logger.error(
			{ err: error, refundId: refund.id },
			'refund.request_failed'
		);
	}
};

export const retryRefundRequests = async (c: Context<AppEnv>) => {
	const refunds = await RefundData.getUnrequestedRefunds(
		c.var.prisma,
		new Date(Date.now() - 2 * 60_000)
	);

	for (const refund of refunds) {
		await requestRefund(c, refund);
	}
};

const handleRefundEvent = async (
	c: Context<AppEnv>,
	event: PaystackWebhookEvent,
	data: unknown
) => {
	const { transaction_reference: reference } = RefundEventSchema.parse(data);
	const refund = await RefundData.getRefundByReference(c.var.prisma, reference);

	if (!refund) {
		c.var.logger.warn({ event, reference }, 'refund.unknown');
		return;
	}

	if (event === PaystackWebhookEvent.RefundProcessed) {
		await runSerializable(c.var.prisma, tx =>
			RefundData.markRefundProcessed(tx, refund)
		);
		return;
	}

	await RefundData.markRefundFailed(c.var.prisma, refund.id, event);

	Sentry.captureMessage(`Paystack refund ${event}`, {
		level: 'error',
		tags: { feature: 'refunds' },
		extra: { refundId: refund.id, orderId: refund.orderId, reference }
	});
};

export const retryPaystackWebhookEvents = async (
	c: Context<AppEnv>,
	options: { force?: boolean } = {}
) => {
	const events = await claimRetryableWebhookEvents(
		c.var.prisma,
		PAYSTACK_WEBHOOK_PROVIDER,
		options
	);

	let failed = 0;

	for (const event of events) {
		const { data } = event.payload as { data?: unknown };

		const result = await processPaystackWebhookEvent(c, {
			claimId: event.id,
			event: event.eventType,
			data,
			externalId: event.externalId
		});

		if (result.ok) continue;

		failed++;

		if (event.attempts >= WEBHOOK_MAX_ATTEMPTS) {
			Sentry.captureException(result.error, {
				tags: { feature: 'webhooks', eventType: event.eventType },
				extra: {
					webhookEventId: event.id,
					externalId: event.externalId,
					attempts: event.attempts
				}
			});
		}
	}

	c.var.logger.info(
		{ claimed: events.length, failed },
		'paystack.webhook.retries_done'
	);

	return { claimed: events.length, failed };
};
