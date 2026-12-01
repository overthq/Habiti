import { Prisma } from '../../generated/prisma/client';
import type { PrismaClient } from '../../config/prisma';
import * as Shapes from './shapes';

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
