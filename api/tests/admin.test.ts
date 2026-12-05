import { describe, expect, test } from 'bun:test';
import { randomUUID } from 'crypto';

import prisma from '../src/config/prisma';
import { AccessTokenRole } from '../src/core/logic/auth';
import { scenarios } from '../src/test/factories';
import { createTestApp } from './harness';

const { send } = createTestApp();

const asAdmin = async (method: string, path: string, body?: unknown) =>
	send(method, `/admin${path}`, {
		as: { role: AccessTokenRole.Admin },
		body
	});

const storeExists = async (id: string) =>
	(await prisma.store.count({ where: { id } })) === 1;

describe('deleting a store', () => {
	test('is allowed while it has never handled money', async () => {
		const { store } = await scenarios.merchant(prisma);

		expect((await asAdmin('DELETE', `/stores/${store.id}`)).status).toBe(200);
		expect(await storeExists(store.id)).toBe(false);
	});

	test('is refused once it has', async () => {
		const { store } = await scenarios.storeWithBalance(prisma);

		expect((await asAdmin('DELETE', `/stores/${store.id}`)).status).toBe(409);
		expect(await storeExists(store.id)).toBe(true);
	});

	test('of one that does not exist is a 404', async () => {
		expect((await asAdmin('DELETE', `/stores/${randomUUID()}`)).status).toBe(
			404
		);
	});
});

// This router matches in registration order, so a `/:id` route registered
// before `/bulk` would take these with `bulk` as the id.
describe('deleting in bulk', () => {
	test('reaches stores', async () => {
		const one = await scenarios.merchant(prisma);
		const two = await scenarios.merchant(prisma);

		const { status, body } = await asAdmin('DELETE', '/stores/bulk', {
			ids: [one.store.id, two.store.id]
		});

		expect(status).toBe(200);
		expect(body).toEqual({ count: 2 });
		expect(await storeExists(one.store.id)).toBe(false);
	});

	test('reaches products', async () => {
		const { store } = await scenarios.merchant(prisma);
		const create = () =>
			prisma.product.create({
				data: {
					name: 'Hat',
					description: 'A hat',
					unitPrice: 1,
					storeId: store.id
				}
			});
		const ids = [(await create()).id, (await create()).id];

		const { body } = await asAdmin('DELETE', '/products/bulk', { ids });

		expect(body).toEqual({ count: 2 });
		expect(await prisma.product.count({ where: { id: { in: ids } } })).toBe(0);
	});
});

describe('listing', () => {
	test('orders carry their store balances as numbers', async () => {
		const { store } = await scenarios.storeWithOrders(prisma);

		const { body } = await asAdmin('GET', '/orders');

		expect(
			body.orders.find((order: any) => order.storeId === store.id).store
		).toMatchObject({ realizedRevenue: 3_300_000, paidOut: 0 });
	});

	test("a store's products are its own", async () => {
		const { store, products } = await scenarios.storeWithProducts(prisma);
		await scenarios.storeWithProducts(prisma);

		const { body } = await asAdmin('GET', `/stores/${store.id}/products`);

		expect(body.products.map(({ id }: any) => id).sort()).toEqual(
			products.map(({ id }) => id).sort()
		);
	});

	test('users can be filtered to guests or full accounts', async () => {
		const name = `Filter ${randomUUID()}`;
		const [guest, full] = await Promise.all(
			[true, false].map(isAnonymous =>
				prisma.user.create({ data: { name, isAnonymous } })
			)
		);
		const found = async (query: string) =>
			(
				await asAdmin(
					'GET',
					`/users?search=${encodeURIComponent(name)}${query}`
				)
			).body.users.map(({ id }: any) => id);

		expect(await found('&isAnonymous=true')).toEqual([guest!.id]);
		expect(await found('&isAnonymous=false')).toEqual([full!.id]);
		expect(await found('')).toHaveLength(2);
	});

	test('a user that does not exist is a 404', async () => {
		expect((await asAdmin('GET', `/users/${randomUUID()}`)).status).toBe(404);
	});

	test('stores can be filtered by unlisted, with or without a search', async () => {
		const name = `Filter ${randomUUID()}`;
		const [unlisted, listed] = await Promise.all(
			[true, false].map(unlisted =>
				prisma.store.create({ data: { name, unlisted } })
			)
		);
		const found = async (query: string) =>
			(await asAdmin('GET', `/stores?${query}`)).body.stores
				.filter((store: any) => store.name === name)
				.map(({ id }: any) => id);
		const search = `&search=${encodeURIComponent(name.toUpperCase())}`;

		for (const extra of ['', search]) {
			expect(await found(`unlisted=true${extra}`)).toEqual([unlisted!.id]);
			expect(await found(`unlisted=false${extra}`)).toEqual([listed!.id]);
			expect(await found(extra)).toHaveLength(2);
		}
		expect(
			(await asAdmin('GET', `/stores?${search}`)).body.stores
		).toHaveLength(2);
	});
});
