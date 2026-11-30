import { ProductStatus, Prisma } from '../../generated/prisma/client';
import {
	productFiltersToPrismaClause,
	ProductFilters
} from '../../utils/queries';
import type { PrismaClient } from '../../config/prisma';
import * as Shapes from './shapes';

interface CreateProductParams {
	name: string;
	description: string;
	unitPrice: number;
	quantity?: number;
	storeId: string;
	categoryId?: string;
	status?: ProductStatus;
	images?: {
		path: string;
		publicId: string;
	}[];
}

export const createProduct = async (
	prisma: PrismaClient,
	params: CreateProductParams,
	admin: boolean
) => {
	const { images, ...rest } = params;

	let args: Prisma.ProductCreateArgs['data'] = {
		...rest
	};

	if (images && images.length > 0) {
		args.images = {
			createMany: { data: images }
		};
	}

	const product = await prisma.product.create({
		data: {
			...args,
			quantity: params.quantity ?? 0,
			status: params.status ?? ProductStatus.Active
		},
		select: admin ? Shapes.adminProduct : Shapes.product
	});

	return product;
};

interface UpdateProductParams {
	name?: string;
	description?: string;
	unitPrice?: number;
	quantity?: number;
	categoryId?: string;
	status?: ProductStatus;
	images?: {
		path: string;
		publicId: string;
	}[];
}

export const updateProduct = async (
	prisma: PrismaClient,
	productId: string,
	params: UpdateProductParams,
	admin: boolean
) => {
	const { images, ...rest } = params;

	let args: Prisma.ProductUpdateArgs['data'] = {
		...rest
	};

	if (images && images.length > 0) {
		args.images = {
			createMany: { data: images }
		};
	}

	const product = await prisma.product.update({
		where: { id: productId },
		data: args,
		select: admin ? Shapes.adminProduct : Shapes.product
	});

	return product;
};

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

export const getProductReviews = async (
	prisma: PrismaClient,
	productId: string
) => {
	const reviews = await prisma.productReview.findMany({
		where: { productId },
		select: Shapes.review
	});

	return reviews;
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

export const archiveProduct = async (
	prisma: PrismaClient,
	productId: string
) => {
	const [product] = await prisma.$transaction([
		prisma.product.update({
			where: { id: productId },
			data: { status: ProductStatus.Archived }
		}),
		prisma.cartProduct.deleteMany({ where: { productId } }),
		prisma.watchlistProduct.deleteMany({ where: { productId } })
	]);
	return product;
};

interface CreateProductReviewParams {
	productId: string;
	userId: string;
	rating: number;
	body?: string;
}

export const createProductReview = async (
	prisma: PrismaClient,
	params: CreateProductReviewParams
) => {
	const review = await prisma.productReview.create({
		data: params,
		select: Shapes.review
	});

	return review;
};

export const addToWatchlist = async (
	prisma: PrismaClient,
	userId: string,
	productId: string
) => {
	const watchlistItem = await prisma.watchlistProduct.create({
		data: {
			userId,
			productId
		}
	});

	return watchlistItem;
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

export const getRelatedProducts = async (
	prisma: PrismaClient,
	productId: string
) => {
	const product = await prisma.product.findUnique({
		where: { id: productId },
		select: { storeId: true, categories: { select: { categoryId: true } } }
	});

	if (!product) {
		throw new Error('Product not found');
	}

	let relatedProducts = await prisma.product.findMany({
		where: {
			id: { not: productId },
			storeId: product.storeId,
			status: ProductStatus.Active,
			categories: {
				some: { categoryId: { in: product.categories.map(c => c.categoryId) } }
			}
		},
		select: Shapes.product,
		take: 5
	});

	if (relatedProducts.length === 0) {
		relatedProducts = await prisma.product.findMany({
			where: {
				id: { not: productId },
				storeId: product.storeId,
				status: ProductStatus.Active
			},
			select: Shapes.product,
			take: 5
		});
	}

	return relatedProducts;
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

interface UpdateProductCategoriesParams {
	productId: string;
	addCategoryIds: string[];
	removeCategoryIds: string[];
}

export const updateProductCategories = async (
	prisma: PrismaClient,
	params: UpdateProductCategoriesParams,
	admin: boolean
) => {
	const { productId, addCategoryIds, removeCategoryIds } = params;

	const existingProduct = await prisma.product.findUnique({
		where: { id: productId }
	});

	if (!existingProduct) {
		throw new Error(`Product ${productId} not found`);
	}

	const product = await prisma.product.update({
		where: { id: productId },
		data: {
			categories: {
				deleteMany: {
					categoryId: { in: removeCategoryIds }
				},
				createMany: {
					data: addCategoryIds.map(categoryId => ({ categoryId }))
				}
			}
		},
		select: {
			...(admin ? Shapes.adminProduct : Shapes.product),
			categories: { select: Shapes.productCategory }
		}
	});

	return product;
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

interface CreateStoreProductCategoryParams {
	storeId: string;
	name: string;
	description: string | undefined;
}

export const createStoreProductCategory = async (
	prisma: PrismaClient,
	params: CreateStoreProductCategoryParams
) => {
	const category = await prisma.storeProductCategory.create({
		data: {
			storeId: params.storeId,
			name: params.name,
			description: params.description ?? null
		}
	});

	return category;
};

interface UpdateStoreProductCategoryParams {
	name?: string;
	description?: string;
}

export const updateStoreProductCategory = async (
	prisma: PrismaClient,
	categoryId: string,
	params: UpdateStoreProductCategoryParams
) => {
	const category = await prisma.storeProductCategory.update({
		where: { id: categoryId },
		data: params
	});

	return category;
};

export const deleteStoreProductCategory = async (
	prisma: PrismaClient,
	categoryId: string
) => {
	const category = await prisma.storeProductCategory.delete({
		where: { id: categoryId }
	});

	return category;
};

export const getStoreProductCategories = async (
	prisma: PrismaClient,
	storeId: string
) => {
	const categories = await prisma.storeProductCategory.findMany({
		where: { storeId },
		orderBy: { createdAt: 'desc' },
		select: Shapes.category
	});

	return categories;
};

export const getProductViewerContext = async (
	prisma: PrismaClient,
	userId: string,
	productId: string
) => {
	const cartProduct = await prisma.cartProduct.findFirst({
		where: { cart: { userId }, productId },
		select: Shapes.cartProduct
	});

	return { cartProduct };
};

export const getProducts = async (
	prisma: PrismaClient,
	filters?: ProductFilters
) => {
	const { where, orderBy } = productFiltersToPrismaClause(filters);

	const products = await prisma.product.findMany({
		where,
		orderBy: orderBy ?? { createdAt: 'desc' },
		select: {
			...Shapes.adminProduct,
			store: { select: Shapes.adminStore },
			categories: { select: Shapes.productCategory }
		}
	});

	return products;
};
