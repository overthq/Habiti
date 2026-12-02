import {
	afterEach,
	beforeEach,
	describe,
	expect,
	mock,
	spyOn,
	test
} from 'bun:test';
import { createHash, createHmac, randomInt, randomUUID } from 'crypto';

import { env } from '../src/config/env';
import prisma from '../src/config/prisma';
import * as CardData from '../src/core/data/cards';
import { NotificationType } from '../src/core/notifications';
import { scenarios } from '../src/test/factories';
import { createTestApp, eventually } from '../src/test/helpers';

const { app, deliverWebhook, services } = createTestApp({ prisma });
const { queueNotification } = services.notifications;

const storeCard = spyOn(CardData, 'storeCard');

afterEach(() => {
	mock.clearAllMocks();
});

const stored = (id: number) =>
	prisma.webhookEvent.findUniqueOrThrow({
		where: {
			provider_externalId: { provider: 'paystack', externalId: String(id) }
		}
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

	test('a charge for the total and fees pays it, once', async () => {
		await deliver('charge.success', charge());
		await deliver('charge.success', charge());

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

	test.each([{ amount: 800_000 }, { currency: 'USD' }])(
		'a charge with %o leaves it unpaid',
		async overrides => {
			await deliver('charge.success', charge(overrides));

			expect(await status()).toBe('PaymentPending');
			expect(await moves()).toBe(0);
			expect(queueNotification).not.toHaveBeenCalled();
		}
	);

	test('a charge for a cancelled order is not recorded', async () => {
		await prisma.order.update({
			where: { id: order.id },
			data: { status: 'Cancelled' }
		});

		await deliver('charge.success', charge());

		expect(await status()).toBe('Cancelled');
		expect(await moves()).toBe(0);
		expect(queueNotification).not.toHaveBeenCalled();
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
