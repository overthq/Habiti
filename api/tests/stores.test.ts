import { beforeAll, describe, expect, test } from 'bun:test';
import { randomUUID } from 'crypto';

import prisma from '../src/config/prisma';
import { scenarios } from '../src/test/factories';
import { createTestApp } from './harness';
import { createSession, isSessionDenied } from '../src/core/data/sessions';
import { AccessTokenRole } from '../src/core/logic/auth';
import { removeStoreManager } from '../src/core/logic/stores';

const { send, redis, services } = createTestApp();

type Seller = { merchant: { id: string }; store: { id: string } };

const asSeller = (
	{ merchant, store }: Seller,
	method: string,
	path: string,
	body?: unknown
) =>
	send(method, `/stores/current${path}`, {
		as: { userId: merchant.id, storeId: store.id },
		body
	});

const orderStatus = async (id: string) =>
	(await prisma.order.findUniqueOrThrow({ where: { id } })).status;

describe('a store can only change what it owns', () => {
	let shop: Awaited<ReturnType<typeof scenarios.storeWithOrders>>;
	let rival: Awaited<ReturnType<typeof scenarios.storeWithProducts>>;

	beforeAll(async () => {
		shop = await scenarios.storeWithOrders(prisma);
		rival = await scenarios.storeWithProducts(prisma);
	});

	test("another store's order cannot be moved or cancelled", async () => {
		const { pending } = shop.orders;
		const stock = () =>
			prisma.product.findUniqueOrThrow({ where: { id: shop.products[0].id } });
		const before = await stock();

		for (const status of ['ReadyForPickup', 'Cancelled']) {
			const res = await asSeller(rival, 'PUT', `/orders/${pending.id}`, {
				status
			});
			expect(res.status).toBe(403);
		}

		expect(await orderStatus(pending.id)).toBe('Pending');
		expect((await stock()).quantity).toBe(before.quantity);
	});

	test('a store cannot mark an unpaid order as paid', async () => {
		const { unpaid } = shop.orders;

		const res = await asSeller(shop, 'PUT', `/orders/${unpaid.id}`, {
			status: 'Pending'
		});

		expect(res.status).toBe(400);
		expect(await orderStatus(unpaid.id)).toBe('PaymentPending');
	});

	test('a store can move and cancel its own orders', async () => {
		const own = await scenarios.storeWithOrders(prisma);
		const { pending, unpaid } = own.orders;

		const moved = await asSeller(own, 'PUT', `/orders/${pending.id}`, {
			status: 'ReadyForPickup'
		});
		const cancelled = await asSeller(own, 'PUT', `/orders/${unpaid.id}`, {
			status: 'Cancelled'
		});

		expect(moved.status).toBe(200);
		expect(cancelled.status).toBe(200);
	});

	test("an admin can still update any store's order", async () => {
		const { orders } = await scenarios.storeWithOrders(prisma);
		const as = { role: AccessTokenRole.Admin };

		const moved = await send('PUT', `/admin/orders/${orders.pending.id}`, {
			as,
			body: { status: 'ReadyForPickup' }
		});
		const paid = await send('PUT', `/admin/orders/${orders.unpaid.id}`, {
			as,
			body: { status: 'Pending' }
		});

		expect(moved.status).toBe(200);
		expect(paid.status).toBe(200);
	});

	test("another store's product cannot be edited or archived", async () => {
		const { products, category } = await scenarios.storeWithProducts(prisma);
		const path = `/products/${products[1].id}`;

		const edited = await asSeller(rival, 'PUT', path, { name: 'Taken' });
		const archived = await asSeller(rival, 'DELETE', path);
		const recategorised = await asSeller(rival, 'PUT', `${path}/categories`, {
			add: [],
			remove: [category.id]
		});

		expect(edited.status).toBe(403);
		expect(archived.status).toBe(403);
		expect(recategorised.status).toBe(403);
		expect(
			await prisma.product.findUniqueOrThrow({
				where: { id: products[1].id },
				select: { name: true, status: true }
			})
		).toEqual({ name: products[1].name, status: 'Active' });
	});

	test("another store's category cannot be renamed, deleted or used", async () => {
		const { category } = await scenarios.storeWithProducts(prisma);
		const path = `/categories/${category.id}`;

		const renamed = await asSeller(rival, 'PUT', path, { name: 'Taken' });
		const deleted = await asSeller(rival, 'DELETE', path);
		const used = await asSeller(
			rival,
			'PUT',
			`/products/${rival.products[1].id}/categories`,
			{ add: [category.id], remove: [] }
		);

		expect(renamed.status).toBe(404);
		expect(deleted.status).toBe(404);
		expect(used.status).toBe(404);
		expect(
			await prisma.storeProductCategory.findUniqueOrThrow({
				where: { id: category.id },
				select: { name: true, products: true }
			})
		).toMatchObject({ name: category.name, products: [{}] });
	});

	test('a store can use, rename and delete its own category', async () => {
		const own = await scenarios.storeWithProducts(prisma);
		const path = `/categories/${own.category.id}`;

		const used = await asSeller(
			own,
			'PUT',
			`/products/${own.products[1].id}/categories`,
			{ add: [own.category.id], remove: [] }
		);
		const renamed = await asSeller(own, 'PUT', path, { name: 'Trainers' });
		const deleted = await asSeller(own, 'DELETE', path);

		expect(used.status).toBe(200);
		expect(renamed.status).toBe(200);
		expect(deleted.status).toBe(204);
	});

	test("a guest cannot add to a shopper's cart", async () => {
		const { store, products, cart } = await scenarios.shopperWithCart(prisma);
		const contents = () =>
			prisma.cartProduct.findMany({
				where: { cartId: cart.id },
				orderBy: { productId: 'asc' }
			});
		const before = await contents();

		const res = await send('POST', '/carts/products', {
			body: {
				storeId: store.id,
				productId: products[0].id,
				quantity: 4,
				cartId: cart.id
			}
		});

		expect(res.status).toBe(200);
		expect(res.body.cartProduct.cartId).not.toBe(cart.id);
		expect(await contents()).toEqual(before);
	});

	test('a guest keeps adding to their own cart', async () => {
		const { store, products } = await scenarios.storeWithProducts(prisma);
		const cart = await prisma.cart.create({ data: { storeId: store.id } });

		const res = await send('POST', '/carts/products', {
			body: {
				storeId: store.id,
				productId: products[0].id,
				quantity: 1,
				cartId: cart.id
			}
		});

		expect(res.body.cartProduct.cartId).toBe(cart.id);
	});
});

describe('the store a request acts on', () => {
	test('comes from the token, never from a header', async () => {
		const { store, category } = await scenarios.storeWithProducts(prisma);
		const { shopper } = await scenarios.shopperWithCart(prisma);
		const options = {
			as: { userId: shopper.id },
			headers: { 'x-market-store-id': store.id }
		};

		const orders = await send('GET', '/stores/current/orders', options);
		const managers = await send('GET', '/stores/current/managers', options);
		const created = await send('POST', '/stores/current/categories', {
			...options,
			body: { name: 'Injected' }
		});

		expect([orders, managers, created].map(({ status }) => status)).toEqual([
			400, 400, 400
		]);
		expect(
			await prisma.storeProductCategory.findMany({
				where: { storeId: store.id }
			})
		).toMatchObject([{ id: category.id }]);
	});
});

describe('removing a manager', () => {
	const remove = (store: { id: string }, by: string, userId: string) =>
		removeStoreManager(
			{ var: { auth: { id: by }, prisma, redis, services } } as never,
			{ storeId: store.id, userId }
		);

	test('ends their sessions, and not those of who removed them', async () => {
		const { store, merchant } = await scenarios.merchant(prisma);
		const { merchant: removed } = await scenarios.merchant(prisma);
		await prisma.storeManager.create({
			data: { storeId: store.id, managerId: removed.id }
		});
		const [theirs, own] = await Promise.all(
			[removed, merchant].map(({ id }) => createSession(prisma, { userId: id }))
		);

		await remove(store, merchant.id, removed.id);

		expect(await isSessionDenied(redis, theirs!.id)).toBe(true);
		expect(await isSessionDenied(redis, own!.id)).toBe(false);
		expect(
			await prisma.storeManager.findMany({ where: { storeId: store.id } })
		).toMatchObject([{ managerId: merchant.id }]);
	});

	test('is refused for the last one', async () => {
		const { store, merchant } = await scenarios.merchant(prisma);
		const session = await createSession(prisma, { userId: merchant.id });

		expect(
			await remove(store, merchant.id, merchant.id).catch(error => error.code)
		).toBe('CannotRemoveLastManager');
		expect(await isSessionDenied(redis, session.id)).toBe(false);
	});
});

describe('an unlisted store', () => {
	test("only appears in an admin's search", async () => {
		const name = `Hidden ${randomUUID()}`;
		const { store, products } = await scenarios.storeWithProducts(prisma);
		await prisma.store.update({
			where: { id: store.id },
			data: { name, unlisted: true }
		});
		await prisma.product.update({
			where: { id: products[0].id },
			data: { name }
		});
		const search = async (as?: { role: AccessTokenRole }) =>
			(
				await send(
					'GET',
					`/search?query=${encodeURIComponent(name)}`,
					as ? { as } : {}
				)
			).body;

		expect(await search()).toEqual({ products: [], stores: [] });
		expect(await search({ role: AccessTokenRole.Admin })).toMatchObject({
			products: [{ id: products[0].id }],
			stores: [{ id: store.id }]
		});
	});
});
