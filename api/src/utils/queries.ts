import { z } from 'zod';
import { HTTPException } from 'hono/http-exception';

import {
	userFiltersSchema,
	productFiltersSchema,
	orderFiltersSchema
} from '../core/validations/rest';
import type {
	UserFilters,
	ProductFilters,
	OrderFilters
} from '../core/validations/rest';

export { userFiltersSchema, productFiltersSchema, orderFiltersSchema };
export type { UserFilters, ProductFilters, OrderFilters };

export const userFiltersToPrismaClause = (filters?: UserFilters) => {
	const where: any = {};
	let orderBy: any = undefined;

	if (filters?.search) {
		where.OR = [
			{ name: { contains: filters.search, mode: 'insensitive' } },
			{ email: { contains: filters.search, mode: 'insensitive' } }
		];
	}

	if (filters?.suspended !== undefined) {
		where.suspended = filters.suspended;
	}

	if (filters?.isAnonymous !== undefined) {
		where.isAnonymous = filters.isAnonymous;
	}

	if (filters?.orderBy) {
		orderBy = filters.orderBy;
	}

	return { where, orderBy };
};

export const productFiltersToPrismaClause = (filters?: ProductFilters) => {
	const where: any = {};
	let orderBy: any = undefined;

	if (filters?.search) {
		where.name = { contains: filters.search, mode: 'insensitive' };
	}

	if (filters?.categoryId) {
		where.categories = { some: { categoryId: { equals: filters.categoryId } } };
	}

	if (filters?.storeId) {
		where.storeId = filters.storeId;
	}

	if (filters?.status) {
		where.status = filters.status;
	} else {
		where.status = { not: 'Archived' };
	}

	if (filters?.inStock) {
		where.quantity = { gt: 0 };
	}

	if (filters?.minPrice !== undefined && filters?.maxPrice !== undefined) {
		where.unitPrice = { gte: filters.minPrice, lte: filters.maxPrice };
	} else if (filters?.minPrice !== undefined) {
		where.unitPrice = { gte: filters.minPrice };
	} else if (filters?.maxPrice !== undefined) {
		where.unitPrice = { lte: filters.maxPrice };
	}

	if (filters?.orderBy) {
		orderBy = filters.orderBy;
	}

	return { where, orderBy };
};

export const orderFiltersToPrismaClause = (filters?: OrderFilters) => {
	const where: any = {};
	let orderBy: any = undefined;

	if (filters?.search) {
		where.OR = [
			{ user: { name: { contains: filters.search, mode: 'insensitive' } } },
			{ store: { name: { contains: filters.search, mode: 'insensitive' } } }
		];
	}

	if (filters?.status) {
		where.status = filters.status;
	}

	if (filters?.storeId) {
		where.storeId = filters.storeId;
	}

	if (filters?.userId) {
		where.userId = filters.userId;
	}

	if (filters?.minTotal !== undefined && filters?.maxTotal !== undefined) {
		where.total = { gte: filters.minTotal, lte: filters.maxTotal };
	} else if (filters?.minTotal !== undefined) {
		where.total = { gte: filters.minTotal };
	} else if (filters?.maxTotal !== undefined) {
		where.total = { lte: filters.maxTotal };
	}

	if (filters?.dateFrom && filters?.dateTo) {
		where.createdAt = {
			gte: new Date(filters.dateFrom),
			lte: new Date(filters.dateTo)
		};
	} else if (filters?.dateFrom) {
		where.createdAt = { gte: new Date(filters.dateFrom) };
	} else if (filters?.dateTo) {
		where.createdAt = { lte: new Date(filters.dateTo) };
	}

	if (filters?.orderBy) {
		orderBy = filters.orderBy;
	}

	return { where, orderBy };
};

/**
 * Hono's `c.req.query()` returns a flat record, so a bracketed parameter like
 * `orderBy[unitPrice]=desc` — which is what axios sends for a nested object —
 * arrives as the literal key `orderBy[unitPrice]`. The filter schemas expect
 * `orderBy` to be an object, so without this the whole clause is stripped as
 * an unknown key and the sort silently does nothing.
 *
 * Rebuilds the one level of nesting the filter schemas need. Keys without
 * brackets are passed through untouched.
 */
export const parseNestedQuery = (query: Record<string, string>) => {
	const result: Record<string, unknown> = {};

	for (const [key, value] of Object.entries(query)) {
		const match = key.match(/^([^[\]]+)\[([^[\]]+)\]$/);
		const parent = match?.[1];
		const child = match?.[2];

		if (!parent || !child) {
			result[key] = value;
			continue;
		}

		const nested = (result[parent] ?? {}) as Record<string, string>;

		nested[child] = value;
		result[parent] = nested;
	}

	return result;
};

const filterOpsSchema = z
	.object({
		equals: z.any().optional(),
		in: z.array(z.any()).optional(),
		notIn: z.array(z.any()).optional(),
		contains: z.string().optional(),
		startsWith: z.string().optional(),
		endsWith: z.string().optional(),
		mode: z.literal('insensitive').optional(),
		lt: z.number().optional(),
		lte: z.number().optional(),
		gt: z.number().optional(),
		gte: z.number().optional()
	})
	.strict();

interface HydrateQueryOptions {
	allowedFields: readonly string[];
	allowedOrderBy?: readonly string[];
}

/**
 * Validates and shapes a `?filter[…]=…&orderBy[…]=…` query into a Prisma
 * `{ where, orderBy }` clause. The caller MUST pass an allowlist of fields
 * for both filtering and ordering — without it, callers leak the ability to
 * filter/sort on any column (and any operator) the underlying Prisma model
 * exposes.
 *
 * Throws `HTTPException(400)` on invalid input so the central errorHandler
 * shapes the response.
 */
export const hydrateQuery = (
	query: Record<string, unknown>,
	opts: HydrateQueryOptions
) => {
	const { allowedFields, allowedOrderBy = allowedFields } = opts;

	if (allowedFields.length === 0) {
		throw new Error('hydrateQuery requires a non-empty allowedFields list');
	}

	const fieldEnum = z.enum(allowedFields as [string, ...string[]]);
	const orderEnum = z.enum(allowedOrderBy as [string, ...string[]]);

	const filterSchema = z.partialRecord(fieldEnum, filterOpsSchema).optional();
	const orderBySchema = z
		.partialRecord(orderEnum, z.enum(['asc', 'desc']))
		.optional();

	const filterParse = filterSchema.safeParse(query.filter);
	const orderByParse = orderBySchema.safeParse(query.orderBy);

	if (!filterParse.success || !orderByParse.success) {
		const errors = [
			...(filterParse.success
				? []
				: filterParse.error.issues.map(e => ({
						field: ['filter', ...e.path].join('.'),
						message: e.message,
						code: e.code
					}))),
			...(orderByParse.success
				? []
				: orderByParse.error.issues.map(e => ({
						field: ['orderBy', ...e.path].join('.'),
						message: e.message,
						code: e.code
					})))
		];

		throw new HTTPException(400, { message: 'Invalid query', cause: errors });
	}

	const filter = filterParse.data ?? {};
	const orderBy = orderByParse.data ?? {};

	return {
		...(Object.keys(filter).length ? { where: filter } : {}),
		...(Object.keys(orderBy).length ? { orderBy } : {})
	};
};
