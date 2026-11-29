import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';

import type { AppEnv } from '../types/hono';
import { zodHook } from '../utils/validation';
import { authenticate, optionalAuth } from '../middleware/auth';
import * as ProductLogic from '../core/logic/products';
import * as Schemas from '../core/validations/rest';
import {
	body,
	GetProductResponse,
	idParams,
	json,
	Product,
	ProductReview,
	serialize
} from '../core/validations/responses';

const products = new OpenAPIHono<AppEnv>({ defaultHook: zodHook });

products.openapi(
	createRoute({
		method: 'get',
		path: '/{id}',
		middleware: [optionalAuth] as const,
		request: { params: idParams },
		responses: { 200: json(GetProductResponse, 'A product') }
	}),
	async c => {
		const result = await ProductLogic.getProductById(
			c,
			c.req.valid('param').id
		);
		return c.json(serialize(GetProductResponse, result), 200);
	}
);

const ReviewsResponse = z.object({ reviews: z.array(ProductReview) });

products.openapi(
	createRoute({
		method: 'get',
		path: '/{id}/reviews',
		middleware: [optionalAuth] as const,
		request: { params: idParams },
		responses: { 200: json(ReviewsResponse, "A product's reviews") }
	}),
	async c => {
		const reviews = await ProductLogic.getProductReviews(
			c,
			c.req.valid('param').id
		);
		return c.json(serialize(ReviewsResponse, { reviews }), 200);
	}
);

const ReviewResponse = z.object({ review: ProductReview });

products.openapi(
	createRoute({
		method: 'post',
		path: '/{id}/reviews',
		middleware: [authenticate] as const,
		request: { params: idParams, body: body(Schemas.createReviewBodySchema) },
		responses: { 200: json(ReviewResponse, 'The new review') }
	}),
	async c => {
		const { rating, body } = c.req.valid('json');

		const review = await ProductLogic.createProductReview(c, {
			productId: c.req.valid('param').id,
			rating,
			body
		});

		return c.json(serialize(ReviewResponse, { review }), 200);
	}
);

const ProductsResponse = z.object({ products: z.array(Product) });

products.openapi(
	createRoute({
		method: 'get',
		path: '/{id}/related',
		middleware: [optionalAuth] as const,
		request: { params: idParams },
		responses: { 200: json(ProductsResponse, 'Products like this one') }
	}),
	async c => {
		const products = await ProductLogic.getRelatedProducts(
			c,
			c.req.valid('param').id
		);
		return c.json(serialize(ProductsResponse, { products }), 200);
	}
);

export default products;
