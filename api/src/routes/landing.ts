import { createRoute, OpenAPIHono } from '@hono/zod-openapi';

import type { AppEnv } from '../types/hono';
import { optionalAuth } from '../middleware/auth';
import * as StoreLogic from '../core/logic/stores';
import * as ProductLogic from '../core/logic/products';
import {
	json,
	LandingHighlightsResponse,
	serialize
} from '../core/validations/responses';

const landing = new OpenAPIHono<AppEnv>();

landing.openapi(
	createRoute({
		method: 'get',
		path: '/highlights',
		middleware: [optionalAuth] as const,
		responses: {
			200: json(LandingHighlightsResponse, 'Stores and products to feature')
		}
	}),
	async c => {
		const [trendingStores, featuredProducts] = await Promise.all([
			StoreLogic.getTrendingStores(c, { take: 6 }),
			ProductLogic.getFeaturedProducts(c, { take: 8 })
		]);

		return c.json(
			serialize(LandingHighlightsResponse, {
				trendingStores,
				featuredProducts
			}),
			200
		);
	}
);

export default landing;
