import { describe, expect, test } from 'bun:test';

import prisma from '../../config/prisma';
import { scenarios } from '../../test/factories';
import {
	authedRequest,
	createFakeServices,
	createTestApp,
	signAccessToken
} from '../../test/helpers';
import { AccessTokenRole } from './auth';
import { handleChargeSuccess } from './payments';
import { rootLogger } from '../../services/logger';

const suite = process.env.DATABASE_URL?.includes('_e2e')
	? describe
	: describe.skip;

const services = createFakeServices();
Object.assign(services.notifications, { queueNotification: async () => {} });

const { app } = createTestApp({ prisma, services });

const asAdmin = async (method: string, path: string, body: unknown) =>
	app.request(
		authedRequest(
			`/admin${path}`,
			await signAccessToken({ role: AccessTokenRole.Admin }),
			{ method, body: JSON.stringify(body) }
		)
	);

const bulk = async (ids: string[], value: string) => {
	const res = await asAdmin('POST', '/orders/bulk', {
		ids,
		field: 'status',
		value
	});

	return { status: res.status, body: await res.json() };
};

const status = async (id: string) =>
	(await prisma.order.findUniqueOrThrow({ where: { id } })).status;

const moves = async (orderId: string) =>
	(
		await prisma.ledgerTransaction.findMany({
			where: { orderId },
			select: { idempotencyKey: true },
			orderBy: { idempotencyKey: 'asc' }
		})
	).map(move => move.idempotencyKey.replace(`order:${orderId}:`, ''));

suite('an order never advances without its money', () => {
	test('an admin marking an order paid records the payment once', async () => {
		const { orders } = await scenarios.storeWithOrders(prisma);
		const { id } = orders.unpaid;
		const order = await prisma.order.update({
			where: { id },
			data: { serviceFee: 10_000 }
		});

		const paid = await asAdmin('PUT', `/orders/${id}`, { status: 'Pending' });

		expect(paid.status).toBe(200);
		expect(await moves(id)).toEqual(['paid', 'paid:fee']);

		await handleChargeSuccess(
			{ var: { prisma, services, logger: rootLogger } } as any,
			{
				reference: 'late-charge',
				amount: order.total + order.transactionFee + order.serviceFee,
				currency: 'NGN',
				orderId: id
			} as any
		);

		expect(await moves(id)).toEqual(['paid', 'paid:fee']);
	});

	test('a bulk update moves money and stock, and skips what it cannot do', async () => {
		const { orders, products } = await scenarios.storeWithOrders(prisma);
		const stock = async () =>
			(
				await prisma.product.findUniqueOrThrow({
					where: { id: products[0].id }
				})
			).quantity;
		const before = await stock();

		const cancelled = await bulk(
			[orders.pending.id, orders.completed.id],
			'Cancelled'
		);
		const completed = await bulk([orders.readyForPickup.id], 'Completed');

		expect(cancelled).toEqual({ status: 200, body: { count: 1 } });
		expect(completed).toEqual({ status: 200, body: { count: 1 } });
		expect(await status(orders.pending.id)).toBe('Cancelled');
		expect(await status(orders.completed.id)).toBe('Completed');
		expect(await moves(orders.pending.id)).toEqual(['paid', 'refunded']);
		expect(await moves(orders.readyForPickup.id)).toEqual([
			'completed',
			'paid'
		]);
		expect(await stock()).toBe(before + 1);
	});
});
