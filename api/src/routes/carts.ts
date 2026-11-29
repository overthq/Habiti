import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';

import type { AppEnv } from '../types/hono';
import { zodHook } from '../utils/validation';
import { authenticate, optionalAuth } from '../middleware/auth';
import * as CartLogic from '../core/logic/carts';
import * as Schemas from '../core/validations/rest';
import {
	body,
	CartProduct,
	GetCartResponse,
	idParams,
	json,
	serialize
} from '../core/validations/responses';

const carts = new OpenAPIHono<AppEnv>({ defaultHook: zodHook });

carts.openapi(
	createRoute({
		method: 'get',
		path: '/{id}',
		middleware: [optionalAuth] as const,
		request: { params: idParams },
		responses: { 200: json(GetCartResponse, 'A cart and its fees') }
	}),
	async c => {
		const result = await CartLogic.getCartById(c, c.req.valid('param').id);
		return c.json(serialize(GetCartResponse, result), 200);
	}
);

const CartProductResponse = z.object({ cartProduct: CartProduct });

carts.openapi(
	createRoute({
		method: 'post',
		path: '/products',
		middleware: [optionalAuth] as const,
		request: { body: body(Schemas.addProductToCartBodySchema) },
		responses: { 200: json(CartProductResponse, 'The added product') }
	}),
	async c => {
		const cartProduct = await CartLogic.addProductToCart(
			c,
			c.req.valid('json')
		);
		return c.json(serialize(CartProductResponse, { cartProduct }), 200);
	}
);

const cartProductParams = z.object({ id: z.string(), productId: z.string() });

carts.openapi(
	createRoute({
		method: 'put',
		path: '/{id}/products/{productId}',
		middleware: [authenticate] as const,
		request: {
			params: cartProductParams,
			body: body(Schemas.updateCartProductBodySchema)
		},
		responses: { 200: json(CartProductResponse, 'The updated product') }
	}),
	async c => {
		const { id, productId } = c.req.valid('param');

		const cartProduct = await CartLogic.updateCartProductQuantity(c, {
			cartId: id,
			productId,
			quantity: c.req.valid('json').quantity
		});
		return c.json(serialize(CartProductResponse, { cartProduct }), 200);
	}
);

carts.openapi(
	createRoute({
		method: 'delete',
		path: '/{id}/products/{productId}',
		middleware: [authenticate] as const,
		request: { params: cartProductParams },
		responses: { 200: json(CartProductResponse, 'The removed product') }
	}),
	async c => {
		const { id, productId } = c.req.valid('param');

		const cartProduct = await CartLogic.removeProductFromCart(c, {
			cartId: id,
			productId
		});
		return c.json(serialize(CartProductResponse, { cartProduct }), 200);
	}
);

export default carts;
