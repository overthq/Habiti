import { ProductStatus } from '../../generated/prisma/client';
import type { PrismaClient } from '../../config/prisma';
import * as Shapes from './shapes';

export const getProductById = async (
	prisma: PrismaClient,
	productId: string,
	admin: boolean
) => {
	const product = await prisma.product.findUnique({
		where: { id: productId },
		select: {
			...(admin ? Shapes.adminProduct : Shapes.product),
			store: { select: admin ? Shapes.adminStore : Shapes.store },
			categories: { select: Shapes.productCategory },
			reviews: { select: Shapes.review }
		}
	});

	return product;
};

export const getProductsByStoreId = async (
	prisma: PrismaClient,
	storeId: string,
	{ includeArchived = false }: { includeArchived?: boolean } = {}
) => {
	const products = await prisma.product.findMany({
		where: {
			storeId,
			...(includeArchived ? {} : { status: { not: ProductStatus.Archived } })
		},
		select: {
			...Shapes.product,
			categories: { select: Shapes.productCategory }
		},
		orderBy: { createdAt: 'desc' }
	});

	return products;
};

export const removeFromWatchlist = async (
	prisma: PrismaClient,
	userId: string,
	productId: string
) => {
	await prisma.watchlistProduct.delete({
		where: {
			userId_productId: {
				userId,
				productId
			}
		}
	});
};

interface CreateProductOptionParams {
	productId: string;
	name: string;
	description: string | undefined;
}

export const createProductOption = async (
	prisma: PrismaClient,
	params: CreateProductOptionParams
) => {
	const productOption = await prisma.productOption.create({
		data: {
			productId: params.productId,
			name: params.name,
			description: params.description ?? null
		}
	});

	return productOption;
};

export interface GetFeaturedProductsOptions {
	take?: number;
}

export const getFeaturedProducts = async (
	prisma: PrismaClient,
	options: GetFeaturedProductsOptions = {}
) => {
	const take = options.take ?? 8;

	const where = {
		status: ProductStatus.Active,
		store: { unlisted: false }
	};
	const select = { ...Shapes.product, store: { select: Shapes.store } };

	const saves = await prisma.watchlistProduct.groupBy({
		by: ['productId'],
		where: { user: { isAnonymous: false }, product: where },
		_count: true,
		orderBy: { _count: { productId: 'desc' } },
		take
	});
	const saveCounts = new Map(saves.map(s => [s.productId, s._count]));
	const savedIds = [...saveCounts.keys()];

	const saved = await prisma.product.findMany({
		where: { id: { in: savedIds } },
		select,
		orderBy: { createdAt: 'desc' }
	});
	const newest = await prisma.product.findMany({
		where: { ...where, id: { notIn: savedIds } },
		select,
		orderBy: { createdAt: 'desc' },
		take: take - savedIds.length
	});

	saved.sort((a, b) => saveCounts.get(b.id)! - saveCounts.get(a.id)!);

	return [...saved, ...newest];
};
