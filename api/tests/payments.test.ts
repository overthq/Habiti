import { describe, expect, test } from 'bun:test';
import { randomUUID } from 'crypto';

import prisma from '../src/config/prisma';
import { handleChargeSuccess } from '../src/core/logic/payments';
import { scenarios } from '../src/test/factories';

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

		await handleChargeSuccess(
			{
				var: { prisma, logger: { warn() {}, info() {}, error() {} } }
			} as never,
			{
				orderId: orders.pending.id,
				amount: 1,
				reason: undefined,
				card: {
					email: charged,
					signature: randomUUID(),
					authorizationCode: 'AUTH_x',
					bin: '408408',
					last4: '4081',
					expMonth: '12',
					expYear: '2030',
					bank: 'Test Bank',
					cardType: 'visa',
					countryCode: 'NG'
				}
			}
		);

		const owners = await prisma.card.findMany({ where: { email: charged } });
		expect(owners.map(card => card.userId)).toEqual([shopper.id]);
	});
});
