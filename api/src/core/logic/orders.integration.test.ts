import { beforeAll, describe, expect, test } from 'bun:test';

import prisma from '../../config/prisma';
import { OrderStatus } from '../../generated/prisma/client';
import * as OrderData from '../data/orders';
import { scenarios } from '../../test/factories';
import { createTestApp } from '../../test/helpers';

type Shop = Awaited<ReturnType<typeof scenarios.storeWithProducts>>;

const { send } = createTestApp({ prisma });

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
