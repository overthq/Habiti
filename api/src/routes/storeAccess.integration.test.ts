import { beforeAll, describe, expect, test } from 'bun:test';

import prisma from '../config/prisma';
import { scenarios } from '../test/factories';
import {
	authedRequest,
	createFakeServices,
	createTestApp,
	signAccessToken
} from '../test/helpers';
import { AccessTokenRole } from '../core/logic/auth';

const suite = process.env.DATABASE_URL?.includes('_e2e')
	? describe
	: describe.skip;

const services = createFakeServices();
Object.assign(services.notifications, { queueNotification: async () => {} });

const { app } = createTestApp({ prisma, services });

type Seller = { merchant: { id: string }; store: { id: string } };

const send = async (
	token: string,
	method: string,
	path: string,
	body?: unknown
) =>
	app.request(
		authedRequest(path, token, {
			method,
			...(body ? { body: JSON.stringify(body) } : {})
		})
	);

const asSeller = async (
	{ merchant, store }: Seller,
	method: string,
	path: string,
	body?: unknown
) =>
	send(
		await signAccessToken({ userId: merchant.id, storeId: store.id }),
		method,
		`/stores/current${path}`,
		body
	);

const orderStatus = async (id: string) =>
	(await prisma.order.findUniqueOrThrow({ where: { id } })).status;

suite('a store can only change what it owns', () => {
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
		const token = await signAccessToken({ role: AccessTokenRole.Admin });

		const moved = await send(
			token,
			'PUT',
			`/admin/orders/${orders.pending.id}`,
			{
				status: 'ReadyForPickup'
			}
		);
		const paid = await send(token, 'PUT', `/admin/orders/${orders.unpaid.id}`, {
			status: 'Pending'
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

		const res = await app.request('/carts/products', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				storeId: store.id,
				productId: products[0].id,
				quantity: 4,
				cartId: cart.id
			})
		});

		expect(res.status).toBe(200);
		expect((await res.json()).cartProduct.cartId).not.toBe(cart.id);
		expect(await contents()).toEqual(before);
	});

	test('a guest keeps adding to their own cart', async () => {
		const { store, products } = await scenarios.storeWithProducts(prisma);
		const cart = await prisma.cart.create({ data: { storeId: store.id } });

		const res = await app.request('/carts/products', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				storeId: store.id,
				productId: products[0].id,
				quantity: 1,
				cartId: cart.id
			})
		});

		expect((await res.json()).cartProduct.cartId).toBe(cart.id);
	});
});
