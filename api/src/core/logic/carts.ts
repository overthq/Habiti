import type { Context } from 'hono';

import * as CartData from '../data/carts';
import * as ProductData from '../data/products';
import * as Shapes from '../data/shapes';
import type { AppEnv } from '../../types/hono';
import { track } from '../analytics';
import { ProductStatus, type Cart } from '../../generated/prisma/client';
import { LogicError } from './errors';
import { requireUser } from './permissions';

export const getCartById = async (c: Context<AppEnv>, cartId: string) => {
	const cart = await CartData.getCartById(c.var.prisma, cartId);

	if (!cart) {
		throw new LogicError('CartNotFound');
	}

	// Allow access if:
	// 1. Cart belongs to current user
	// 2. Cart is a guest cart (no userId) - anyone with the cart ID can view it
	const isOwner = cart.userId !== null && cart.userId === c.var.auth?.id;
	const isGuestCart = cart.userId === null;

	if (!isOwner && !isGuestCart) {
		if (!c.var.auth?.id) {
			throw new LogicError('NotAuthenticated');
		}

		throw new LogicError('Forbidden');
	}

	const cartViewerContext = c.var.auth?.id
		? {
				cards: await c.var.prisma.card.findMany({
					where: { userId: c.var.auth.id },
					select: Shapes.card
				})
			}
		: null;

	const transaction = calculatePaystackFee(cart.total);
	const service = calculateHabitiFee();
	const total = transaction + service;

	return {
		cart: { ...cart, fees: { transaction, service, total } },
		viewerContext: cartViewerContext
	};
};

export const getCartsByUserId = async (c: Context<AppEnv>, userId: string) => {
	const auth = requireUser(c);

	if (userId !== auth.id) {
		throw new LogicError('Forbidden');
	}

	return CartData.getCartsByUserId(c.var.prisma, userId);
};

interface AddProductToCartInput {
	storeId: string;
	productId: string;
	quantity: number;
	cartId?: string | undefined; // For guest carts
}

export const addProductToCart = async (
	c: Context<AppEnv>,
	input: AddProductToCartInput
) => {
	const { storeId, productId, quantity, cartId } = input;

	if (quantity <= 0) {
		throw new LogicError('InvalidQuantity');
	}

	const product = await ProductData.getProductById(
		c.var.prisma,
		productId,
		false
	);

	if (product?.status !== ProductStatus.Active) {
		throw new LogicError('ProductNotFound');
	}

	if (product.storeId !== storeId) {
		throw new LogicError('ProductStoreMismatch');
	}

	let cart: Cart | null = null;

	if (c.var.auth) {
		const userId = c.var.auth.id;

		cart = await c.var.prisma.cart.upsert({
			where: { userId_storeId: { userId, storeId } },
			update: {},
			create: { userId, storeId }
		});
	} else if (cartId) {
		cart = await c.var.prisma.cart.findUnique({
			where: { id: cartId, userId: null }
		});
	}

	// FIXME: Return 404 when the cart does not exist.
	if (!cart || cart.storeId !== storeId) {
		cart = await c.var.prisma.cart.create({ data: { storeId } });
	}

	// TODO: Prevent case where identical products can exist in the same cart
	const cartProduct = await c.var.prisma.cartProduct.upsert({
		where: { cartId_productId: { cartId: cart.id, productId } },
		update: { quantity },
		create: { cartId: cart.id, productId, quantity }
	});

	track(c, 'product_added_to_cart', storeId, { productId, quantity });

	return cartProduct;
};

interface RemoveProductFromCartInput {
	cartId: string;
	productId: string;
}

export const removeProductFromCart = async (
	c: Context<AppEnv>,
	input: RemoveProductFromCartInput
) => {
	const auth = requireUser(c);
	const { cartId, productId } = input;

	const cart = await CartData.getCartById(c.var.prisma, cartId);

	if (!cart) {
		throw new LogicError('CartNotFound');
	}

	if (cart.userId !== auth.id) {
		throw new LogicError('Forbidden');
	}

	const cartProduct = await c.var.prisma.cartProduct.delete({
		where: { cartId_productId: { cartId, productId } }
	});

	track(c, 'product_removed_from_cart', cart.storeId, { productId, cartId });

	return cartProduct;
};

interface UpdateCartQuantityInput {
	cartId: string;
	productId: string;
	quantity: number;
}

export const updateCartProductQuantity = async (
	c: Context<AppEnv>,
	input: UpdateCartQuantityInput
) => {
	const auth = requireUser(c);
	const { cartId, productId, quantity } = input;

	if (quantity < 0) {
		throw new LogicError('NegativeQuantity');
	}

	const cart = await CartData.getCartById(c.var.prisma, cartId);

	if (!cart) {
		throw new LogicError('CartNotFound');
	}

	if (cart.userId !== auth.id) {
		throw new LogicError('Forbidden');
	}

	const where = { cartId_productId: { cartId, productId } };
	const include = { cart: true, product: true };

	const cartProduct =
		quantity === 0
			? await c.var.prisma.cartProduct.delete({ where, include })
			: await c.var.prisma.cartProduct.upsert({
					where,
					update: { quantity },
					create: { cartId, productId, quantity },
					include
				});

	track(c, 'cart_quantity_updated', cart.storeId, {
		productId,
		cartId,
		newQuantity: quantity
	});

	return cartProduct;
};

interface DeleteCartInput {
	cartId: string;
}

export const deleteCart = async (
	c: Context<AppEnv>,
	input: DeleteCartInput
) => {
	const auth = requireUser(c);
	const { cartId } = input;

	const cart = await CartData.getCartById(c.var.prisma, cartId);

	if (!cart) {
		throw new LogicError('CartNotFound');
	}

	if (cart.userId !== auth.id) {
		throw new LogicError('Forbidden');
	}

	await c.var.prisma.cart.delete({ where: { id: cartId } });

	track(c, 'cart_deleted', cart.storeId, {
		cartId,
		productCount: cart.products.length,
		cartValue: cart.total
	});

	return cart;
};

export const calculatePaystackFee = (subTotal: number) => {
	return Math.min(200000, 0.015 * subTotal + (subTotal >= 250000 ? 10000 : 0));
};

export const calculateHabitiFee = () => 100_00;
