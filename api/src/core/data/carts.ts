import { Prisma, Cart } from '../../generated/prisma/client';
import type { PrismaClient, TransactionClient } from '../../config/prisma';
import * as Shapes from './shapes';

interface UpdateCartQuantityParams {
	cartId: string;
	productId: string;
	quantity: number;
}

// TODO: Make sure that if a regular user is accessing this,
// they must be the cart owner (or otherwise have provable access to it)
// Admins should be able to get the data without restriction.
// For unauthenticated (guest) users, consider linking their session
// to the cart, so we can validate that way.
// Something like:
// - ctx.user.id === cart.userId || cart.sessionId === ctx.sessionId
// In this case, ctx.sessionId would be derived from a cookie.

export const getCartById = async (prisma: PrismaClient, cartId: string) => {
	const cart = await prisma.cart.findUnique({
		where: { id: cartId },
		select: {
			...Shapes.cart,
			products: {
				select: { ...Shapes.cartProduct, product: { select: Shapes.product } },
				orderBy: { product: { name: 'asc' } }
			},
			store: {
				select: {
					...Shapes.store,
					addresses: { select: Shapes.address, take: 1 }
				}
			}
		}
	});

	if (!cart) {
		return null;
	}

	const cartTotal = cart.products.reduce((acc, p) => {
		return acc + p.product.unitPrice * p.quantity;
	}, 0);

	return { ...cart, total: cartTotal };
};

export const getCartsByUserId = async (
	prisma: PrismaClient,
	userId: string,
	query?: Prisma.CartFindManyArgs
) => {
	const carts = await prisma.cart.findMany({
		...query,
		where: { ...query?.where, userId },
		select: {
			...Shapes.cart,
			products: {
				select: { ...Shapes.cartProduct, product: { select: Shapes.product } }
			},
			store: { select: Shapes.store }
		}
	});

	return carts;
};

interface AddProductToCartArgs {
	storeId: string;
	productId: string;
	userId?: string;
	quantity: number;
	cartId?: string; // For updating existing guest carts
}

// TODO: Prevent case where identical products can exist in the same cart
export const addProductToCart = async (
	prisma: PrismaClient,
	args: AddProductToCartArgs
) => {
	let cart: Cart | null;

	if (args.userId) {
		// Authenticated user: upsert by userId + storeId
		cart = await prisma.cart.upsert({
			where: { userId_storeId: { userId: args.userId, storeId: args.storeId } },
			update: {},
			create: { userId: args.userId, storeId: args.storeId }
		});
	} else if (args.cartId) {
		cart = await prisma.cart.findUnique({
			where: { id: args.cartId }
		});

		// FIXME: Return 404 when the cart does not exist.
		if (!cart || cart.userId !== null || cart.storeId !== args.storeId) {
			cart = await prisma.cart.create({
				data: { storeId: args.storeId }
			});
		}
	} else {
		cart = await prisma.cart.create({
			data: { storeId: args.storeId }
		});
	}

	const cartProduct = await prisma.cartProduct.upsert({
		where: { cartId_productId: { cartId: cart.id, productId: args.productId } },
		update: { quantity: args.quantity },
		create: {
			cartId: cart.id,
			productId: args.productId,
			quantity: args.quantity
		}
	});

	return cartProduct;
};

interface RemoveProductFromCartArgs {
	userId: string;
	cartId: string;
	productId: string;
}

export const removeProductFromCart = async (
	prisma: PrismaClient,
	args: RemoveProductFromCartArgs
) => {
	const cart = await prisma.cart.findUnique({
		where: { id: args.cartId, userId: args.userId }
	});

	if (!cart) {
		return null;
	}

	const cartProduct = await prisma.cartProduct.delete({
		where: {
			cartId_productId: { cartId: args.cartId, productId: args.productId }
		}
	});

	return cartProduct;
};

export const updateCartProductQuantity = async (
	prisma: PrismaClient,
	params: UpdateCartQuantityParams
) => {
	const { cartId, productId, quantity } = params;

	if (quantity <= 0) {
		return prisma.cartProduct.delete({
			where: { cartId_productId: { cartId, productId } },
			include: { cart: true, product: true }
		});
	} else {
		return prisma.cartProduct.upsert({
			where: { cartId_productId: { cartId, productId } },
			update: { quantity },
			create: { cartId, productId, quantity },
			include: { cart: true, product: true }
		});
	}
};

export const deleteCartById = async (
	prisma: TransactionClient,
	cartId: string
) => {
	await prisma.cart.delete({ where: { id: cartId } });
};
