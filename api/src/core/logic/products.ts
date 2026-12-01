import type { Context } from 'hono';

import { ProductStatus } from '../../generated/prisma/client';
import type { StripUndefined } from '../../utils/objects';
import * as ProductData from '../data/products';
import * as Shapes from '../data/shapes';

import type { AppEnv } from '../../types/hono';
import { track } from '../analytics';
import {
	productFiltersToPrismaClause,
	type ProductFilters
} from '../../utils/queries';
import { LogicError } from './errors';
import { assertStoreScope, requireUser } from './permissions';

export interface CreateProductInput {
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
	c: Context<AppEnv>,
	input: CreateProductInput
) => {
	const { storeId, images, ...data } = input;

	assertStoreScope(c, storeId);

	const product = await c.var.prisma.product.create({
		data: {
			...data,
			storeId,
			quantity: data.quantity ?? 0,
			status: data.status ?? ProductStatus.Active,
			...(images?.length && { images: { createMany: { data: images } } })
		},
		select: c.var.isAdmin ? Shapes.adminProduct : Shapes.product
	});

	track(c, 'product_created', storeId, {
		productId: product.id,
		productName: product.name,
		unitPrice: product.unitPrice,
		quantity: product.quantity,
		status: product.status
	});

	return product;
};

export interface UpdateProductInput {
	productId: string;
	name?: string | undefined;
	description?: string | undefined;
	unitPrice?: number | undefined;
	quantity?: number | undefined;
	categoryId?: string | undefined;
	status?: ProductStatus | undefined;
	images?: { path: string; publicId: string }[] | undefined;
}

export const updateProduct = async (
	c: Context<AppEnv>,
	input: UpdateProductInput
) => {
	const { productId, images, ...fields } = input;

	const existingProduct = await ProductData.getProductById(
		c.var.prisma,
		productId,
		c.var.isAdmin
	);

	if (!existingProduct) {
		throw new LogicError('ProductNotFound');
	}

	// TODO: To simplify store manager actions, it might make sense
	// to not have the /stores/current concept, and just pass in the
	// store we are referring to explicitly every time.

	assertStoreScope(c, existingProduct.storeId);

	const product = await c.var.prisma.product.update({
		where: { id: productId },
		data: {
			...(fields as StripUndefined<typeof fields>),
			...(images?.length && { images: { createMany: { data: images } } })
		},
		select: c.var.isAdmin ? Shapes.adminProduct : Shapes.product
	});

	track(c, 'product_updated', product.storeId, {
		productId: product.id,
		productName: product.name,
		updatedFields: Object.keys(input).filter(key => key !== 'productId')
	});

	return product;
};

export const getProductById = async (c: Context<AppEnv>, productId: string) => {
	const product = await ProductData.getProductById(
		c.var.prisma,
		productId,
		c.var.isAdmin
	);

	if (!product) {
		throw new LogicError('ProductNotFound');
	}

	const isVisible =
		c.var.isAdmin ||
		product.status === ProductStatus.Active ||
		(product.status === ProductStatus.Draft &&
			product.storeId === c.var.auth?.storeId);

	if (!isVisible) {
		throw new LogicError('ProductNotFound');
	}

	const viewerContext = c.var.auth
		? {
				cartProduct: await c.var.prisma.cartProduct.findFirst({
					where: { cart: { userId: c.var.auth.id }, productId },
					select: Shapes.cartProduct
				})
			}
		: null;

	track(c, 'product_viewed', product.storeId, {
		productId: product.id,
		productName: product.name,
		unitPrice: product.unitPrice
	});

	return { product, viewerContext };
};

export const getProductReviews = async (
	c: Context<AppEnv>,
	productId: string
) => {
	const product = await ProductData.getProductById(
		c.var.prisma,
		productId,
		c.var.isAdmin
	);

	if (!product) {
		throw new LogicError('ProductNotFound');
	}

	return c.var.prisma.productReview.findMany({
		where: { productId },
		select: Shapes.review
	});
};

export const getProductsByStoreId = async (
	c: Context<AppEnv>,
	storeId: string
) => {
	return ProductData.getProductsByStoreId(c.var.prisma, storeId);
};

interface ArchiveProductInput {
	productId: string;
}

export const archiveProduct = async (
	c: Context<AppEnv>,
	input: ArchiveProductInput
) => {
	const { productId } = input;

	const product = await ProductData.getProductById(
		c.var.prisma,
		productId,
		c.var.isAdmin
	);

	if (!product) {
		throw new LogicError('ProductNotFound');
	}

	assertStoreScope(c, product.storeId);

	await c.var.prisma.$transaction([
		c.var.prisma.product.update({
			where: { id: productId },
			data: { status: ProductStatus.Archived }
		}),
		c.var.prisma.cartProduct.deleteMany({ where: { productId } }),
		c.var.prisma.watchlistProduct.deleteMany({ where: { productId } })
	]);

	track(c, 'product_archived', product.storeId, {
		productId: product.id,
		productName: product.name,
		unitPrice: product.unitPrice,
		quantity: product.quantity
	});

	return product;
};

interface CreateProductReviewInput {
	productId: string;
	rating: number;
	body: string | undefined;
}

export const createProductReview = async (
	c: Context<AppEnv>,
	input: CreateProductReviewInput
) => {
	const auth = requireUser(c);
	const { productId, rating, body } = input;

	if (rating < 1 || rating > 5) {
		throw new LogicError('ProductInvalidRating');
	}

	const product = await ProductData.getProductById(
		c.var.prisma,
		productId,
		c.var.isAdmin
	);

	if (!product) {
		throw new LogicError('ProductNotFound');
	}

	const review = await c.var.prisma.productReview.create({
		data: { productId, userId: auth.id, rating, ...(body && { body }) },
		select: Shapes.review
	});

	track(c, 'product_review_created', product.storeId, {
		productId,
		rating,
		hasBody: !!body
	});

	return review;
};

export const getFeaturedProducts = async (
	c: Context<AppEnv>,
	options: ProductData.GetFeaturedProductsOptions = {}
) => {
	return ProductData.getFeaturedProducts(c.var.prisma, options);
};

interface AddToWatchlistInput {
	productId: string;
}

export const addToWatchlist = async (
	c: Context<AppEnv>,
	input: AddToWatchlistInput
) => {
	const auth = requireUser(c);
	const { productId } = input;

	const product = await ProductData.getProductById(
		c.var.prisma,
		productId,
		c.var.isAdmin
	);

	if (!product) {
		throw new LogicError('ProductNotFound');
	}

	const watchlistItem = await c.var.prisma.watchlistProduct.create({
		data: { userId: auth.id, productId }
	});

	track(c, 'product_added_to_watchlist', product.storeId, {
		productId,
		productName: product.name
	});

	return watchlistItem;
};

interface RemoveFromWatchlistInput {
	productId: string;
}

export const removeFromWatchlist = async (
	c: Context<AppEnv>,
	input: RemoveFromWatchlistInput
) => {
	const auth = requireUser(c);
	const { productId } = input;

	const product = await ProductData.getProductById(
		c.var.prisma,
		productId,
		c.var.isAdmin
	);

	if (!product) {
		throw new LogicError('ProductNotFound');
	}

	await ProductData.removeFromWatchlist(c.var.prisma, auth.id, productId);

	track(c, 'product_removed_from_watchlist', product.storeId, {
		productId,
		productName: product.name
	});

	return product;
};

export const getRelatedProducts = async (
	c: Context<AppEnv>,
	productId: string
) => {
	const product = await c.var.prisma.product.findUnique({
		where: { id: productId },
		select: { storeId: true, categories: { select: { categoryId: true } } }
	});

	if (!product) {
		throw new LogicError('ProductNotFound');
	}

	const sameStore = {
		id: { not: productId },
		storeId: product.storeId,
		status: ProductStatus.Active
	};

	const sameCategory = await c.var.prisma.product.findMany({
		where: {
			...sameStore,
			categories: {
				some: { categoryId: { in: product.categories.map(p => p.categoryId) } }
			}
		},
		select: Shapes.product,
		take: 5
	});

	if (sameCategory.length > 0) return sameCategory;

	return c.var.prisma.product.findMany({
		where: sameStore,
		select: Shapes.product,
		take: 5
	});
};

interface CreateProductOptionInput {
	productId: string;
	name: string;
	description: string | undefined;
}

export const createProductOption = async (
	c: Context<AppEnv>,
	input: CreateProductOptionInput
) => {
	const { productId, name, description } = input;

	const product = await ProductData.getProductById(
		c.var.prisma,
		productId,
		c.var.isAdmin
	);

	if (!product) {
		throw new LogicError('ProductNotFound');
	}

	assertStoreScope(c, product.storeId);

	const productOption = await ProductData.createProductOption(c.var.prisma, {
		productId,
		name,
		description
	});

	track(c, 'product_option_created', product.storeId, {
		productId,
		optionName: name,
		hasDescription: !!description
	});

	return productOption;
};

const assertStoreOwnsCategories = async (
	c: Context<AppEnv>,
	storeId: string,
	categoryIds: string[]
) => {
	const ids = [...new Set(categoryIds)];

	const owned = await c.var.prisma.storeProductCategory.count({
		where: { id: { in: ids }, storeId }
	});

	if (owned !== ids.length) {
		throw new LogicError('NotFound');
	}
};

interface UpdateProductCategoriesInput {
	productId: string;
	addCategoryIds: string[];
	removeCategoryIds: string[];
}

export const updateProductCategories = async (
	c: Context<AppEnv>,
	input: UpdateProductCategoriesInput
) => {
	const { productId, addCategoryIds, removeCategoryIds } = input;

	const existingProduct = await ProductData.getProductById(
		c.var.prisma,
		productId,
		c.var.isAdmin
	);

	if (!existingProduct) {
		throw new LogicError('ProductNotFound');
	}

	assertStoreScope(c, existingProduct.storeId);

	await assertStoreOwnsCategories(c, existingProduct.storeId, addCategoryIds);

	const product = await c.var.prisma.product.update({
		where: { id: productId },
		data: {
			categories: {
				deleteMany: { categoryId: { in: removeCategoryIds } },
				createMany: {
					data: addCategoryIds.map(categoryId => ({ categoryId }))
				}
			}
		},
		select: {
			...(c.var.isAdmin ? Shapes.adminProduct : Shapes.product),
			categories: { select: Shapes.productCategory }
		}
	});

	track(c, 'product_categories_updated', existingProduct.storeId, {
		productId,
		categoriesAdded: addCategoryIds.length,
		categoriesRemoved: removeCategoryIds.length
	});

	return product;
};

interface CreateStoreProductCategoryInput {
	name: string;
	description: string | undefined;
}

export const createStoreProductCategory = async (
	c: Context<AppEnv>,
	input: CreateStoreProductCategoryInput
) => {
	const { storeId } = assertStoreScope(c);

	const category = await c.var.prisma.storeProductCategory.create({
		data: {
			storeId,
			name: input.name,
			description: input.description ?? null
		}
	});

	track(c, 'store_category_created', storeId, {
		categoryId: category.id,
		categoryName: category.name,
		hasDescription: !!category.description
	});

	return category;
};

interface UpdateStoreProductCategoryInput {
	categoryId: string;
	name?: string;
	description?: string;
}

export const updateStoreProductCategory = async (
	c: Context<AppEnv>,
	input: UpdateStoreProductCategoryInput
) => {
	const { storeId } = assertStoreScope(c);
	const { categoryId, ...updateData } = input;

	await assertStoreOwnsCategories(c, storeId, [categoryId]);

	const category = await c.var.prisma.storeProductCategory.update({
		where: { id: categoryId },
		data: updateData
	});

	track(c, 'store_category_updated', storeId, {
		categoryId: category.id,
		categoryName: category.name,
		updatedFields: Object.keys(updateData)
	});

	return category;
};

interface DeleteStoreProductCategoryInput {
	categoryId: string;
}

export const deleteStoreProductCategory = async (
	c: Context<AppEnv>,
	input: DeleteStoreProductCategoryInput
) => {
	const { storeId } = assertStoreScope(c);
	const { categoryId } = input;

	await assertStoreOwnsCategories(c, storeId, [categoryId]);

	const category = await c.var.prisma.storeProductCategory.delete({
		where: { id: categoryId }
	});

	track(c, 'store_category_deleted', storeId, {
		categoryId: category.id,
		categoryName: category.name
	});

	return category;
};

export const getStoreProductCategories = async (
	c: Context<AppEnv>,
	storeId: string
) => {
	return c.var.prisma.storeProductCategory.findMany({
		where: { storeId },
		orderBy: { createdAt: 'desc' },
		select: Shapes.category
	});
};

export const getProducts = async (
	c: Context<AppEnv>,
	filters?: ProductFilters
) => {
	const { where, orderBy } = productFiltersToPrismaClause(filters);

	return c.var.prisma.product.findMany({
		where,
		orderBy: orderBy ?? { createdAt: 'desc' },
		select: {
			...Shapes.adminProduct,
			store: { select: Shapes.adminStore },
			categories: { select: Shapes.productCategory }
		}
	});
};
