import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';

import type { AppEnv } from '../types/hono';
import { zodHook } from '../utils/validation';
import { optionalAuth } from '../middleware/auth';
import * as SearchLogic from '../core/logic/search';
import * as Schemas from '../core/validations/rest';
import { json, Product, serialize, Store } from '../core/validations/responses';

const search = new OpenAPIHono<AppEnv>({ defaultHook: zodHook });

const SearchResponse = z.object({
	products: z.array(Product),
	stores: z.array(Store)
});

search.openapi(
	createRoute({
		method: 'get',
		path: '/',
		middleware: [optionalAuth] as const,
		request: { query: Schemas.searchQuerySchema },
		responses: { 200: json(SearchResponse, 'Matching products and stores') }
	}),
	async c => {
		const result = await SearchLogic.globalSearch(
			c,
			c.req.valid('query').query
		);
		return c.json(serialize(SearchResponse, result), 200);
	}
);

export default search;
