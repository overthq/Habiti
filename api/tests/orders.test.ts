import { beforeAll, describe, expect, test } from 'bun:test';

import prisma from '../src/config/prisma';
import { OrderStatus } from '../src/generated/prisma/client';
import * as OrderData from '../src/core/data/orders';
import { scenarios } from '../src/test/factories';
import { handleChargeSuccess } from '../src/core/logic/payments';
import { AccessTokenRole } from '../src/core/logic/auth';
import { rootLogger } from '../src/services/logger';
import { createTestApp } from '../src/test/helpers';

type Shop = Awaited<ReturnType<typeof scenarios.storeWithProducts>>;

const { send, services } = createTestApp({ prisma });

const order = (
	shopper: { id: string },
	body: { cartId: string; cardId?: string }
) =>
	send('POST', '/users/current/orders', { as: { userId: shopper.id }, body });

const productCount = (cartId: string) =>
	prisma.cartProduct.count({ where: { cartId } });

describe('ordering guards', () => {
	let shop: Shop;
	let draft: Shop['products'][number];

	beforeAll(async () => {
		shop = await scenarios.storeWithProducts(prisma);
		draft = shop.products[2];
	});

	test("another shopper's card is refused and the cart survives", async () => {
		const victim = await scenarios.shopperWithCards(prisma);
		const { shopper, cart } = await scenarios.shopperWithCart(prisma);

		const res = await order(shopper, {
			cartId: cart.id,
			cardId: victim.card.id
		});

		expect(res.status).toBe(404);
		expect(await productCount(cart.id)).toBe(2);
		expect(await prisma.order.count({ where: { userId: shopper.id } })).toBe(0);
	});

	test('a missing or empty cart is reported as such', async () => {
		const { shopper, cart } = await scenarios.shopperWithCart(prisma);
		await prisma.cartProduct.deleteMany({ where: { cartId: cart.id } });

		const empty = await order(shopper, { cartId: cart.id });
		const missing = await order(shopper, { cartId: 'no-such-cart' });

		expect(empty.status).toBe(400);
		expect(empty.body).toEqual({ message: 'Cart is empty' });
		expect(missing.status).toBe(404);
		expect(missing.body).toEqual({ message: 'Cart not found' });
	});

	test('a product that stopped being active cannot be ordered', async () => {
		const { shopper, cart, products } = await scenarios.shopperWithCart(prisma);
		await prisma.product.update({
			where: { id: products[0].id },
			data: { status: 'Draft' }
		});

		const res = await order(shopper, { cartId: cart.id });

		expect(res.status).toBe(404);
		expect(await productCount(cart.id)).toBe(2);
	});

	test("another store's product cannot be ordered through a cart", async () => {
		const { shopper, cart } = await scenarios.shopperWithCart(prisma);
		await prisma.cartProduct.create({
			data: { cartId: cart.id, productId: shop.products[0].id, quantity: 1 }
		});

		const res = await order(shopper, { cartId: cart.id });

		expect(res.status).toBe(403);
	});

	test("drafts and other stores' products cannot be added to a cart", async () => {
		const { shopper, store } = await scenarios.shopperWithCart(prisma);
		const add = (storeId: string, productId: string) =>
			send('POST', '/carts/products', {
				as: { userId: shopper.id },
				body: { storeId, productId, quantity: 1 }
			});

		expect((await add(shop.store.id, draft.id)).status).toBe(404);
		expect((await add(store.id, shop.products[0].id)).status).toBe(403);
		expect((await add(shop.store.id, shop.products[0].id)).status).toBe(200);
	});

	test('only the store sees its drafts', async () => {
		const {
			shopper,
			merchant: rival,
			store: rivalStore
		} = await scenarios.shopperWithCart(prisma);
		const path = `/products/${draft.id}`;

		const status = async (url: string, options?: Parameters<typeof send>[2]) =>
			(await send('GET', url, options)).status;

		expect(await status(path)).toBe(404);
		expect(
			await status(path, { headers: { 'x-market-store-id': shop.store.id } })
		).toBe(404);
		expect(await status(path, { as: { userId: shopper.id } })).toBe(404);
		expect(
			await status(path, {
				as: { userId: rival.id, storeId: rivalStore.id }
			})
		).toBe(404);
		expect(
			await status(`/stores/current/products/${draft.id}`, {
				as: { userId: shop.merchant.id, storeId: shop.store.id }
			})
		).toBe(200);
	});

	test("another shopper's unpaid order cannot be paid for", async () => {
		const { orders } = await scenarios.storeWithOrders(prisma);
		const { shopper } = await scenarios.shopperWithCart(prisma);

		const res = await send('POST', '/users/current/cards/authorize', {
			as: { userId: shopper.id },
			body: { orderId: orders.unpaid.id }
		});

		expect(res.status).toBe(403);
	});

	test('a pickup confirmed during a cancellation does not undo it', async () => {
		const { shopper, orders } = await scenarios.storeWithOrders(prisma);
		const order = orders.readyForPickup;
		let confirmation: ReturnType<typeof send> | undefined;

		await prisma.$transaction(async tx => {
			await OrderData.updateOrderStatus(tx, order, OrderStatus.Cancelled);

			confirmation = send(
				'POST',
				`/users/current/orders/${order.id}/confirm-pickup`,
				{ as: { userId: shopper.id } }
			);

			// Long enough for the request to block on the row held above.
			await Bun.sleep(300);
		});

		expect((await confirmation!).status).toBe(400);
		expect(
			await prisma.order.findUniqueOrThrow({ where: { id: order.id } })
		).toMatchObject({ status: 'Cancelled' });
		expect(
			await prisma.ledgerTransaction.count({
				where: { idempotencyKey: `order:${order.id}:completed` }
			})
		).toBe(0);
	});
});

const admin = { role: AccessTokenRole.Admin };

const bulk = (ids: string[], value: string) =>
	send('POST', '/admin/orders/bulk', {
		as: admin,
		body: { ids, field: 'status', value }
	});

const orderStatus = async (id: string) =>
	(await prisma.order.findUniqueOrThrow({ where: { id } })).status;

const moves = async (orderId: string) =>
	(
		await prisma.ledgerTransaction.findMany({
			where: { orderId },
			select: { idempotencyKey: true },
			orderBy: { idempotencyKey: 'asc' }
		})
	).map(move => move.idempotencyKey.replace(`order:${orderId}:`, ''));

describe('stock', () => {
	const quantity = async (id: string) =>
		(await prisma.product.findUniqueOrThrow({ where: { id } })).quantity;

	test('an order takes it, empties the cart and asks for payment', async () => {
		const { shopper, cart, products } = await scenarios.shopperWithCart(prisma);
		const before = await quantity(products[0].id);

		const { status, body } = await order(shopper, { cartId: cart.id });

		expect(status).toBe(200);
		expect(body.order).toMatchObject({
			status: 'PaymentPending',
			total: 3_300_000,
			transactionFee: 59_500,
			serviceFee: 10_000
		});
		expect(body.cardAuthorizationData.access_code).toBeString();
		expect(await quantity(products[0].id)).toBe(before - 1);
		expect(await prisma.cart.count({ where: { id: cart.id } })).toBe(0);
	});

	test('the last one cannot be sold twice', async () => {
		const one = await scenarios.shopperWithCart(prisma);
		const two = await scenarios.shopperWithCart(prisma);
		const [belt, shoes] = [one.products[1], one.products[0]];
		const carts = [one.cart, two.cart];
		await prisma.cart.update({
			where: { id: two.cart.id },
			data: {
				storeId: one.store.id,
				products: {
					deleteMany: {},
					create: [belt, shoes].map(product => ({
						productId: product.id,
						quantity: 1
					}))
				}
			}
		});
		await prisma.product.update({
			where: { id: shoes.id },
			data: { quantity: 1 }
		});
		const beltsBefore = await quantity(belt.id);

		const results = await Promise.all([
			order(one.shopper, { cartId: one.cart.id }),
			order(two.shopper, { cartId: two.cart.id })
		]);

		expect(results.map(({ status }) => status).sort()).toEqual([200, 409]);
		expect(await quantity(shoes.id)).toBe(0);
		// The refused order gives back what it took of the other product.
		expect(await quantity(belt.id)).toBe(beltsBefore - 1);
		expect(
			await prisma.cart.count({
				where: { id: { in: carts.map(({ id }) => id) } }
			})
		).toBe(1);
	});
});

describe('an order never advances without its money', () => {
	test('an admin marking an order paid records the payment once', async () => {
		const { orders } = await scenarios.storeWithOrders(prisma);
		const { id } = orders.unpaid;
		const order = await prisma.order.update({
			where: { id },
			data: { serviceFee: 10_000 }
		});

		const paid = await send('PUT', `/admin/orders/${id}`, {
			as: admin,
			body: { status: 'Pending' }
		});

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
		expect(await orderStatus(orders.pending.id)).toBe('Cancelled');
		expect(await orderStatus(orders.completed.id)).toBe('Completed');
		expect(await moves(orders.pending.id)).toEqual(['paid', 'refunded']);
		expect(await moves(orders.readyForPickup.id)).toEqual([
			'completed',
			'paid'
		]);
		expect(await stock()).toBe(before + 1);
	});
});
