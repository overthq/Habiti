import {
	afterEach,
	beforeEach,
	describe,
	expect,
	mock,
	spyOn,
	test
} from 'bun:test';
import * as Sentry from '@sentry/bun';
import { createHash, createHmac, randomInt, randomUUID } from 'crypto';

import { env } from '../src/config/env';
import prisma from '../src/config/prisma';
import * as CardData from '../src/core/data/cards';
import { getCustomerCredit } from '../src/core/data/ledger';
import {
	claimRetryableWebhookEvents,
	PAYSTACK_WEBHOOK_PROVIDER
} from '../src/core/data/webhookEvents';
import {
	retryPaystackWebhookEvents,
	retryRefundRequests
} from '../src/core/logic/payments';
import * as Paystack from '../src/lib/paystack';
import { NotificationType } from '../src/core/notifications';
import { rootLogger } from '../src/services/logger';
import { scenarios } from '../src/test/factories';
import { createTestApp, eventually } from './harness';

const { app, deliverWebhook, services } = createTestApp();
const { queueNotification } = services.notifications;

const storeCard = spyOn(CardData, 'storeCard');
const captureException = spyOn(Sentry, 'captureException');
const captureMessage = spyOn(Sentry, 'captureMessage');
const createRefund = spyOn(Paystack, 'createRefund');

afterEach(() => {
	mock.clearAllMocks();
});

const stored = (id: number) =>
	prisma.webhookEvent.findFirstOrThrow({
		where: { provider: 'paystack', externalId: String(id) }
	});

// Waits for the event to be handled, which happens after the response.
const deliver = async (
	event: string,
	data: Record<string, unknown>,
	id = randomInt(2 ** 40),
	status = 'Processed'
) => {
	const response = await deliverWebhook(event, { id, ...data });

	await eventually(async () =>
		expect((await stored(id)).status as string).toBe(status)
	);

	return response;
};

const cardAuthorization = () => ({
	authorization_code: `AUTH_${randomUUID()}`,
	signature: `SIG_${randomUUID()}`,
	bin: '408408',
	last4: '4081',
	exp_month: '12',
	exp_year: '2030',
	card_type: 'visa',
	bank: 'Test Bank',
	country_code: 'NG'
});

describe('paying for an order', () => {
	let order: { id: string; total: number };
	let shopper: { id: string; name: string };

	beforeEach(async () => {
		const scenario = await scenarios.storeWithOrders(prisma);
		shopper = scenario.shopper;
		order = await prisma.order.update({
			where: { id: scenario.orders.unpaid.id },
			data: { transactionFee: 2_250, serviceFee: 10_000 }
		});

		await prisma.userPushToken.createMany({
			data: [
				{ userId: shopper.id, token: `shopper-${shopper.id}`, type: 'Shopper' },
				{
					userId: scenario.merchant.id,
					token: `merchant-${shopper.id}`,
					type: 'Merchant'
				}
			]
		});
	});

	const charge = (overrides: Record<string, unknown> = {}) => ({
		amount: order.total + 12_250,
		currency: 'NGN',
		reference: randomUUID(),
		metadata: JSON.stringify({ orderId: order.id }),
		authorization: { card_type: 'transfer' },
		...overrides
	});

	const status = async () =>
		(await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status;

	const moves = () =>
		prisma.ledgerTransaction.count({ where: { orderId: order.id } });

	const refunds = () =>
		prisma.refund.findMany({
			where: { orderId: order.id },
			select: { reason: true, status: true, amount: true },
			orderBy: { createdAt: 'asc' }
		});

	test('a charge for the total and fees pays it, once', async () => {
		const paid = charge();

		await deliver('charge.success', paid);
		await deliver('charge.success', paid);

		expect(await status()).toBe('Pending');
		expect(await moves()).toBe(2);
		expect(queueNotification.mock.calls).toEqual([
			[
				{
					type: NotificationType.NewOrder,
					data: {
						orderId: order.id,
						customerName: shopper.name,
						amount: order.total
					},
					recipientTokens: [`merchant-${shopper.id}`]
				}
			]
		]);
	});

	test('a charge for the wrong amount leaves it unpaid and is refunded', async () => {
		await deliver('charge.success', charge({ amount: 800_000 }));

		expect(await status()).toBe('PaymentPending');
		expect(await refunds()).toEqual([
			{ reason: 'AmountMismatch', status: 'Requested', amount: 800_000n }
		]);
		expect(queueNotification.mock.calls).toEqual([
			[
				{
					type: NotificationType.PaymentRefunded,
					data: {
						orderId: order.id,
						storeName: expect.any(String),
						amount: 800_000,
						reason: 'AmountMismatch'
					},
					recipientTokens: [`shopper-${shopper.id}`]
				}
			]
		]);
	});

	test('a charge in another currency leaves it unpaid and is reported', async () => {
		await deliver('charge.success', charge({ currency: 'USD' }));

		expect(await status()).toBe('PaymentPending');
		expect(await moves()).toBe(0);
		expect(await refunds()).toEqual([]);
		expect(captureMessage).toHaveBeenCalledWith(
			'Paystack charge in an unexpected currency',
			expect.objectContaining({ tags: { feature: 'payments' } })
		);
	});

	test('a second payment for a paid order is refunded', async () => {
		const first = charge();
		const second = charge();

		await deliver('charge.success', first);
		await deliver('charge.success', second);
		await deliver('charge.success', first);

		expect(await status()).toBe('Pending');
		expect(await moves()).toBe(3);
		expect(await refunds()).toEqual([
			{
				reason: 'DuplicatePayment',
				status: 'Requested',
				amount: BigInt(second.amount)
			}
		]);
		expect(createRefund.mock.calls).toEqual([
			[{ transaction: second.reference, amount: second.amount }]
		]);
	});

	test('a wrong amount for a paid order is refunded', async () => {
		await deliver('charge.success', charge());
		await deliver('charge.success', charge({ amount: 100 }));

		expect(await status()).toBe('Pending');
		expect(await refunds()).toEqual([
			{ reason: 'AmountMismatch', status: 'Requested', amount: 100n }
		]);
	});

	describe('a charge for a cancelled order', () => {
		beforeEach(async () => {
			await prisma.order.update({
				where: { id: order.id },
				data: { status: 'Cancelled' }
			});
		});

		const refund = (reference: string) =>
			prisma.refund.findUniqueOrThrow({
				where: { transactionReference: reference }
			});
		const owed = () => getCustomerCredit(prisma, shopper.id);

		test('is refunded in full, once, and the shopper is told', async () => {
			const paid = charge();

			await deliver('charge.success', paid);
			await deliver('charge.success', paid);

			expect(await status()).toBe('Cancelled');
			expect(await refund(paid.reference)).toMatchObject({
				reason: 'OrderCancelled',
				status: 'Requested',
				amount: BigInt(paid.amount)
			});
			expect(createRefund.mock.calls).toEqual([
				[{ transaction: paid.reference, amount: paid.amount }]
			]);
			expect(await owed()).toBe(BigInt(paid.amount));
			expect(queueNotification.mock.calls).toEqual([
				[
					{
						type: NotificationType.PaymentRefunded,
						data: {
							orderId: order.id,
							storeName: expect.any(String),
							amount: paid.amount,
							reason: 'OrderCancelled'
						},
						recipientTokens: [`shopper-${shopper.id}`]
					}
				]
			]);
		});

		test('is no longer owed once Paystack has refunded it', async () => {
			const paid = charge();

			await deliver('charge.success', paid);
			await deliver('refund.processed', {
				status: 'processed',
				transaction_reference: paid.reference
			});

			const { id, status } = await refund(paid.reference);
			expect(status).toBe('Processed');
			expect(await owed()).toBe(0n);
			expect(
				await prisma.ledgerTransaction.findMany({
					where: { refundId: id },
					select: { reason: true },
					orderBy: { sequence: 'asc' }
				})
			).toEqual([{ reason: 'OrderPaid' }, { reason: 'RefundIssued' }]);
		});

		test('stays owed and is reported when Paystack cannot refund it', async () => {
			const paid = charge();

			await deliver('charge.success', paid);
			await deliver('refund.needs-attention', {
				status: 'needs-attention',
				transaction_reference: paid.reference
			});

			expect(await refund(paid.reference)).toMatchObject({
				status: 'Failed',
				failureReason: 'refund.needs-attention'
			});
			expect(await owed()).toBe(BigInt(paid.amount));
			expect(captureMessage).toHaveBeenCalledWith(
				'Paystack refund refund.needs-attention',
				expect.objectContaining({ tags: { feature: 'refunds' } })
			);
		});

		test('is asked for again when Paystack does not take the request', async () => {
			const paid = charge();
			createRefund.mockRejectedValueOnce(new Error('Paystack unavailable'));

			await deliver('charge.success', paid);
			expect((await refund(paid.reference)).status).toBe('Pending');

			await prisma.refund.update({
				where: { transactionReference: paid.reference },
				data: { createdAt: new Date(Date.now() - 3 * 60_000) }
			});
			await retryRefundRequests({
				var: { prisma, services, logger: rootLogger }
			} as never);

			expect((await refund(paid.reference)).status).toBe('Requested');
			expect(createRefund).toHaveBeenCalledTimes(2);
		});
	});

	test('a charge for an order that advanced without one is recorded quietly', async () => {
		await prisma.order.update({
			where: { id: order.id },
			data: { status: 'ReadyForPickup' }
		});

		await deliver('charge.success', charge());

		expect(await status()).toBe('ReadyForPickup');
		expect(await moves()).toBe(2);
		expect(queueNotification).not.toHaveBeenCalled();
	});

	test('a rejected bank transfer tells the shopper and leaves it unpaid', async () => {
		await deliver(
			'bank.transfer.rejected',
			charge({ amount: 100, gateway_response: 'Incorrect amount' })
		);

		expect(await status()).toBe('PaymentPending');
		expect(await moves()).toBe(0);
		expect(queueNotification.mock.calls).toEqual([
			[
				{
					type: NotificationType.PaymentRejected,
					data: { orderId: order.id },
					recipientTokens: [`shopper-${shopper.id}`]
				}
			]
		]);
	});

	test('a rejected transfer is ignored once the order is paid', async () => {
		await deliver('charge.success', charge());
		queueNotification.mockClear();

		await deliver('bank.transfer.rejected', charge({ amount: 100 }));

		expect(await status()).toBe('Pending');
		expect(queueNotification).not.toHaveBeenCalled();
	});

	test('a delivery that fails is kept, and handled when redelivered', async () => {
		const id = randomInt(2 ** 40);
		const paid = charge({
			customer: { email: 'ada@example.com' },
			authorization: cardAuthorization()
		});
		storeCard.mockRejectedValueOnce(new Error('database unavailable'));

		const first = await deliver('charge.success', paid, id, 'Failed');

		expect(first.status).toBe(200);
		expect(await stored(id)).toMatchObject({ error: 'database unavailable' });

		await deliver('charge.success', paid, id);

		expect(await stored(id)).toMatchObject({ attempts: 2, error: null });
		expect(await moves()).toBe(2);
		expect(queueNotification).toHaveBeenCalledTimes(1);
		expect(await prisma.card.count({ where: { userId: shopper.id } })).toBe(1);
	});
});

describe('retrying webhooks', () => {
	const c = { var: { prisma, services, logger: rootLogger } } as never;
	const retry = (options?: { force?: boolean }) =>
		retryPaystackWebhookEvents(c, options);

	let order: { id: string; total: number };

	beforeEach(async () => {
		const { orders } = await scenarios.storeWithOrders(prisma);
		order = orders.unpaid;
	});

	const minutesFromNow = (minutes: number) =>
		new Date(Date.now() + minutes * 60_000);

	const store = (
		data: Record<string, unknown>,
		overrides: {
			receivedAt?: Date;
			status?: 'Received' | 'Failed';
			attempts?: number;
			nextAttemptAt?: Date;
		} = {}
	) => {
		const externalId = String(randomInt(2 ** 40));

		return prisma.webhookEvent.create({
			data: {
				provider: PAYSTACK_WEBHOOK_PROVIDER,
				eventType: 'charge.success',
				externalId,
				payload: { event: 'charge.success', data: { id: externalId, ...data } },
				attempts: 1,
				receivedAt: minutesFromNow(-3),
				...overrides
			}
		});
	};

	const charge = () => ({
		amount: order.total,
		currency: 'NGN',
		reference: randomUUID(),
		metadata: { orderId: order.id }
	});

	const reload = (id: string) =>
		prisma.webhookEvent.findUniqueOrThrow({ where: { id } });
	const status = async () =>
		(await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status;

	test('a charge that was never finished pays the order', async () => {
		const event = await store(charge());

		await retry();

		expect(await status()).toBe('Pending');
		expect(await reload(event.id)).toMatchObject({
			status: 'Processed',
			attempts: 2
		});
	});

	test('a charge from the last 2 minutes is left to the request handling it', async () => {
		const event = await store(charge(), { receivedAt: new Date() });

		await retry();

		expect(await status()).toBe('PaymentPending');
		expect(await reload(event.id)).toMatchObject({
			status: 'Received',
			attempts: 1
		});
	});

	test('a failed charge waits until its next attempt is due', async () => {
		const event = await store(charge(), {
			status: 'Failed',
			attempts: 2,
			nextAttemptAt: minutesFromNow(3)
		});

		await retry();
		expect(await status()).toBe('PaymentPending');

		await prisma.webhookEvent.update({
			where: { id: event.id },
			data: { nextAttemptAt: minutesFromNow(-1) }
		});
		await retry();

		expect(await status()).toBe('Pending');
	});

	test('overlapping runs each take a delivery once', async () => {
		const event = await store(charge());
		const claim = () =>
			claimRetryableWebhookEvents(prisma, PAYSTACK_WEBHOOK_PROVIDER);

		const runs = await Promise.all([claim(), claim(), claim()]);
		const claims = runs.flat().filter(claimed => claimed.id === event.id);

		expect(claims).toHaveLength(1);
		expect(claims[0]?.nextAttemptAt?.getTime()).toBeGreaterThan(Date.now());
	});

	test('a delivery that keeps failing stops after 6 attempts and is reported', async () => {
		const event = await store(
			{ amount: 'not a number' },
			{ status: 'Failed', attempts: 5 }
		);

		await retry();

		expect(await reload(event.id)).toMatchObject({
			status: 'Failed',
			attempts: 6
		});
		expect(captureException).toHaveBeenCalledWith(expect.anything(), {
			tags: { feature: 'webhooks', eventType: 'charge.success' },
			extra: {
				webhookEventId: event.id,
				externalId: event.externalId,
				attempts: 6
			}
		});

		await prisma.webhookEvent.update({
			where: { id: event.id },
			data: { nextAttemptAt: minutesFromNow(-1) }
		});
		await retry();
		expect((await reload(event.id)).attempts).toBe(6);

		await retry({ force: true });
		expect((await reload(event.id)).attempts).toBe(7);
	});
});

describe('Paystack webhooks', () => {
	const event = () => ({ reference: randomUUID(), metadata: null });

	test('a delivery is stored, and ignored when it arrives again', async () => {
		const id = randomInt(2 ** 40);
		const data = event();

		const first = await deliver('charge.success', data, id);
		const again = await deliver('charge.success', data, id);

		expect(first.status).toBe(200);
		expect(again.body).toEqual({ message: 'Webhook already processed.' });
		expect(await stored(id)).toMatchObject({
			eventType: 'charge.success',
			status: 'Processed'
		});
	});

	test('a delivery without an id is recognised by its body', async () => {
		const data = event();
		const body = JSON.stringify({ event: 'charge.success', data });
		const externalId = `sha256:${createHash('sha256').update(body).digest('hex')}`;
		const find = () => prisma.webhookEvent.findFirst({ where: { externalId } });

		await deliverWebhook('charge.success', data);
		await eventually(async () =>
			expect(await find()).toMatchObject({ status: 'Processed' })
		);

		expect((await deliverWebhook('charge.success', data)).body).toEqual({
			message: 'Webhook already processed.'
		});
	});

	const post = (body: string, signature: string) =>
		app.request('/webhooks/paystack', {
			method: 'POST',
			headers: { 'x-paystack-signature': signature },
			body
		});

	test('a body with the wrong signature is refused and not stored', async () => {
		const id = randomInt(2 ** 40);
		const body = JSON.stringify({ event: 'charge.success', data: { id } });

		expect((await post(body, 'not-a-real-signature')).status).toBe(400);
		expect(await stored(id).catch(() => null)).toBeNull();
	});

	test('a body that is not JSON is accepted, so it is not sent again', async () => {
		const signature = createHmac('sha512', env.PAYSTACK_SECRET_KEY)
			.update('not json')
			.digest('hex');

		expect((await post('not json', signature)).status).toBe(200);
	});
});

describe('saving a card', () => {
	test('follows the buyer, not the email that was charged', async () => {
		const { shopper, orders } = await scenarios.storeWithOrders(prisma);
		const charged = shopper.email!;
		await prisma.user.update({
			where: { id: shopper.id },
			data: { email: `new-${randomUUID()}@e2e.habiti.test` }
		});
		await prisma.user.create({
			data: { name: 'Stranger', email: charged }
		});

		await deliver('charge.success', {
			amount: 1,
			customer: { email: charged },
			metadata: { orderId: orders.pending.id },
			authorization: cardAuthorization()
		});

		const owners = await prisma.card.findMany({ where: { email: charged } });
		expect(owners.map(card => card.userId)).toEqual([shopper.id]);
	});
});
