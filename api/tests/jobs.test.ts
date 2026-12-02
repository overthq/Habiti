import { afterEach, describe, expect, mock, test } from 'bun:test';
import { randomUUID } from 'crypto';
import path from 'path';

import prisma from '../src/config/prisma';
import * as OrderData from '../src/core/data/orders';
import { pruneSessions } from '../src/core/logic/auth';
import {
	completeStalePickups,
	expirePendingPayments
} from '../src/core/logic/orders';
import { pruneAnonymousUsers } from '../src/core/logic/users';
import { NotificationType } from '../src/core/notifications';
import { jobs } from '../src/scripts/jobs';
import { rootLogger } from '../src/services/logger';
import { scenarios } from '../src/test/factories';
import { createTestApp } from './harness';

const { services } = createTestApp();
const c = { var: { prisma, services, logger: rootLogger } } as never;

afterEach(() => {
	mock.clearAllMocks();
});

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);
const DAY = 24 * 60;

test('render.yaml runs every job on its schedule', async () => {
	const blueprint = Bun.YAML.parse(
		await Bun.file(path.join(import.meta.dir, '../../render.yaml')).text()
	) as { services: { name: string; schedule: string; startCommand: string }[] };

	expect(
		blueprint.services.map(({ name, schedule, startCommand }) => ({
			name,
			schedule,
			startCommand
		}))
	).toEqual(
		Object.entries(jobs).map(([name, { schedule }]) => ({
			name: `habiti-job-${name}`,
			schedule,
			startCommand: `bun run job ${name}`
		}))
	);
});

describe('expiring unpaid orders', () => {
	test('cancels one unpaid for 35 minutes, restocks it and tells the shopper', async () => {
		const { shopper, orders, products } =
			await scenarios.storeWithOrders(prisma);
		await prisma.userPushToken.create({
			data: { userId: shopper.id, token: `shopper-${shopper.id}` }
		});
		await prisma.order.update({
			where: { id: orders.unpaid.id },
			data: { createdAt: ago(36) }
		});
		const stock = () =>
			prisma.product.findUniqueOrThrow({ where: { id: products[1].id } });
		const before = (await stock()).quantity;

		await expirePendingPayments(c);

		const order = await prisma.order.findUniqueOrThrow({
			where: { id: orders.unpaid.id }
		});
		expect(order.status).toBe('Cancelled');
		expect((await stock()).quantity).toBe(before + 1);
		expect(services.notifications.queueNotification).toHaveBeenCalledWith({
			type: NotificationType.OrderCancelled,
			data: { orderId: order.id, storeName: expect.any(String) },
			recipientTokens: [`shopper-${shopper.id}`]
		});
	});

	test('leaves one placed in the last 35 minutes', async () => {
		const { orders } = await scenarios.storeWithOrders(prisma);

		await expirePendingPayments(c);

		const order = await prisma.order.findUniqueOrThrow({
			where: { id: orders.unpaid.id }
		});
		expect(order.status).toBe('PaymentPending');
	});
});

describe('completing stale pickups', () => {
	test('completes an order ready for pickup for 5 days', async () => {
		const { orders } = await scenarios.storeWithOrders(prisma);
		await prisma.order.update({
			where: { id: orders.readyForPickup.id },
			data: { readyForPickupAt: ago(5 * DAY + 1) }
		});

		await completeStalePickups(c);

		const order = await prisma.order.findUniqueOrThrow({
			where: { id: orders.readyForPickup.id }
		});
		expect(order.status).toBe('Completed');
	});

	test('counts from when the order became ready, not its last change', async () => {
		const { orders } = await scenarios.storeWithOrders(prisma);
		const ready = await OrderData.updateOrderStatus(
			prisma as never,
			orders.pending,
			'ReadyForPickup'
		);
		expect(ready.readyForPickupAt).not.toBeNull();
		await prisma.$executeRaw`
			UPDATE "Order" SET "updatedAt" = ${ago(10 * DAY)} WHERE "id" = ${ready.id}
		`;

		await completeStalePickups(c);

		const order = await prisma.order.findUniqueOrThrow({
			where: { id: ready.id }
		});
		expect(order.status).toBe('ReadyForPickup');
	});
});

describe('pruning', () => {
	const guest = (createdAt: Date) =>
		prisma.user.create({
			data: { name: 'Guest', isAnonymous: true, createdAt }
		});
	const exists = async (id: string) =>
		(await prisma.user.findUnique({ where: { id } })) !== null;

	test('deletes guests idle for 60 days who never ordered', async () => {
		const idle = await guest(ago(61 * DAY));
		const recent = await guest(ago(DAY));

		await pruneAnonymousUsers(c);

		expect(await exists(idle.id)).toBe(false);
		expect(await exists(recent.id)).toBe(true);
	});

	test('keeps a guest who ordered', async () => {
		const { orders } = await scenarios.storeWithOrders(prisma);
		await prisma.user.update({
			where: { id: orders.unpaid.userId },
			data: { isAnonymous: true, createdAt: ago(61 * DAY) }
		});

		await pruneAnonymousUsers(c);

		expect(await exists(orders.unpaid.userId)).toBe(true);
	});

	test('deletes long-expired refresh tokens and their idle sessions', async () => {
		const user = await prisma.user.create({ data: { name: 'Ada' } });
		const session = await prisma.session.create({
			data: { userId: user.id, lastActiveAt: ago(31 * DAY) }
		});
		const token = await prisma.refreshToken.create({
			data: {
				userId: user.id,
				sessionId: session.id,
				hashedToken: randomUUID(),
				expiresAt: ago(31 * DAY)
			}
		});
		const live = await prisma.session.create({ data: { userId: user.id } });

		await pruneSessions(c);

		expect(
			await prisma.refreshToken.findUnique({ where: { id: token.id } })
		).toBeNull();
		expect(
			await prisma.session.findUnique({ where: { id: session.id } })
		).toBeNull();
		expect(
			await prisma.session.findUnique({ where: { id: live.id } })
		).not.toBeNull();
	});
});
