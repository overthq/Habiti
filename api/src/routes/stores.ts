import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { HTTPException } from 'hono/http-exception';

import type { AppEnv } from '../types/hono';
import { zodHook } from '../utils/validation';
import { authenticate, optionalAuth } from '../middleware/auth';
import { rateLimit } from '../middleware/rateLimit';
import { parseNestedQuery, productFiltersSchema } from '../utils/queries';
import * as AuthLogic from '../core/logic/auth';
import * as StoreLogic from '../core/logic/stores';
import * as Schemas from '../core/validations/rest';
import {
	body,
	GetStoreResponse,
	idParams,
	json,
	noContent,
	Product,
	serialize,
	Store,
	StoreFollower
} from '../core/validations/responses';
import { ProductStatus } from '../generated/prisma/client';

const stores = new OpenAPIHono<AppEnv>({ defaultHook: zodHook });

const storeCreationLimiter = rateLimit({
	prefix: 'stores:create',
	windowSec: 60 * 60,
	limit: 5,
	keyGenerator: c => `user:${c.var.auth?.id}`
});

const CreateStoreResponse = z.object({ store: Store, accessToken: z.string() });

stores.openapi(
	createRoute({
		method: 'post',
		path: '/',
		middleware: [authenticate, storeCreationLimiter] as const,
		request: { body: body(Schemas.createStoreBodySchema) },
		responses: { 201: json(CreateStoreResponse, 'The new store') }
	}),
	async c => {
		const store = await StoreLogic.createStore(c, c.req.valid('json'));
		const accessToken = await AuthLogic.generateStoreAccessToken(
			c.var.auth!,
			store.id
		);

		return c.json(serialize(CreateStoreResponse, { store, accessToken }), 201);
	}
);

stores.openapi(
	createRoute({
		method: 'delete',
		path: '/{id}',
		middleware: [authenticate] as const,
		request: { params: idParams },
		responses: noContent
	}),
	async c => {
		await StoreLogic.deleteStore(c, { storeId: c.req.valid('param').id });
		return c.body(null, 204);
	}
);

const FollowResponse = z.object({ follower: StoreFollower });

stores.openapi(
	createRoute({
		method: 'post',
		path: '/{id}/follow',
		middleware: [authenticate] as const,
		request: { params: idParams },
		responses: { 200: json(FollowResponse, 'The new follow') }
	}),
	async c => {
		const follower = await StoreLogic.followStore(c, {
			storeId: c.req.valid('param').id
		});
		return c.json(serialize(FollowResponse, { follower }), 200);
	}
);

stores.openapi(
	createRoute({
		method: 'post',
		path: '/{id}/unfollow',
		middleware: [authenticate] as const,
		request: { params: idParams },
		responses: { 200: json(FollowResponse, 'The removed follow') }
	}),
	async c => {
		const follower = await StoreLogic.unfollowStore(c, {
			storeId: c.req.valid('param').id
		});
		return c.json(serialize(FollowResponse, { follower }), 200);
	}
);

stores.openapi(
	createRoute({
		method: 'get',
		path: '/{id}',
		middleware: [optionalAuth] as const,
		request: { params: idParams },
		responses: {
			200: json(GetStoreResponse, 'A store with its listed products')
		}
	}),
	async c => {
		const result = await StoreLogic.getStoreById(c, c.req.valid('param').id);
		return c.json(serialize(GetStoreResponse, result), 200);
	}
);

const ProductsResponse = z.object({ products: z.array(Product) });

stores.openapi(
	createRoute({
		method: 'get',
		path: '/{id}/products',
		middleware: [optionalAuth] as const,
		request: { params: idParams },
		responses: { 200: json(ProductsResponse, "A store's listed products") }
	}),
	async c => {
		const filters = productFiltersSchema.parse(parseNestedQuery(c.req.query()));
		const products = await StoreLogic.getStoreProducts(
			c,
			c.req.valid('param').id,
			{ ...filters, status: ProductStatus.Active }
		);

		if (!products) {
			throw new HTTPException(404, { message: 'Store not found' });
		}

		return c.json(serialize(ProductsResponse, { products }), 200);
	}
);

export default stores;
