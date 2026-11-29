import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { HTTPException } from 'hono/http-exception';

import type { AppEnv } from '../types/hono';
import { zodHook } from '../utils/validation';
import { authenticate } from '../middleware/auth';
import { rateLimit } from '../middleware/rateLimit';
import { requireStoreContext } from '../middleware/storeContext';
import {
	hydrateQuery,
	orderFiltersSchema,
	parseNestedQuery,
	productFiltersSchema
} from '../utils/queries';
import { ProductStatus } from '../generated/prisma/client';
import { TransactionStatus, TransactionType } from '../generated/prisma/client';
import { resolveAccountNumber } from '../core/payments';
import * as StoreLogic from '../core/logic/stores';
import * as ProductLogic from '../core/logic/products';
import * as OrderLogic from '../core/logic/orders';
import * as TransactionLogic from '../core/logic/transactions';
import * as PayoutAccountLogic from '../core/logic/payoutAccounts';
import * as AddressLogic from '../core/logic/addresses';
import * as Schemas from '../core/validations/rest';
import * as Shapes from '../core/data/shapes';
import {
	Address,
	body,
	CategorizedProduct,
	GetProductResponse,
	GetStoreResponse,
	idParams,
	json,
	noContent,
	OrderDetail,
	PayoutAccount,
	Product,
	ProductReview,
	serialize,
	Store,
	StoreBalance,
	StoreCustomer,
	StoreManagerWithUser,
	StoreOrder,
	StoreProductCategory,
	StoreTransaction,
	Transaction,
	TransactionDetail,
	VerifyBankAccountResponse
} from '../core/validations/responses';

const currentStore = new OpenAPIHono<AppEnv>({ defaultHook: zodHook });

currentStore.use('*', authenticate, requireStoreContext);

currentStore.openapi(
	createRoute({
		method: 'get',
		path: '/',
		responses: { 200: json(GetStoreResponse, 'The active store') }
	}),
	async c => {
		const result = await StoreLogic.getStoreById(c, c.var.storeId!);
		return c.json(serialize(GetStoreResponse, result), 200);
	}
);

const StoreResponse = z.object({ store: Store });

currentStore.openapi(
	createRoute({
		method: 'put',
		path: '/',
		request: { body: body(Schemas.updateStoreBodySchema) },
		responses: { 200: json(StoreResponse, 'The updated store') }
	}),
	async c => {
		const store = await StoreLogic.updateStore(c, {
			storeId: c.var.storeId!,
			...c.req.valid('json')
		});
		return c.json(serialize(StoreResponse, { store }), 200);
	}
);

const ProductsResponse = z.object({ products: z.array(Product) });

currentStore.openapi(
	createRoute({
		method: 'get',
		path: '/products',
		responses: { 200: json(ProductsResponse, "The store's products") }
	}),
	async c => {
		const products = await StoreLogic.getStoreProducts(
			c,
			c.var.storeId!,
			productFiltersSchema.parse(parseNestedQuery(c.req.query()))
		);
		return c.json(
			serialize(ProductsResponse, { products: products ?? [] }),
			200
		);
	}
);

currentStore.openapi(
	createRoute({
		method: 'get',
		path: '/products/{id}',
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

currentStore.openapi(
	createRoute({
		method: 'get',
		path: '/products/{id}/reviews',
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

currentStore.openapi(
	createRoute({
		method: 'delete',
		path: '/products/{id}',
		request: { params: idParams },
		responses: noContent
	}),
	async c => {
		await ProductLogic.archiveProduct(c, {
			productId: c.req.valid('param').id
		});
		return c.body(null, 204);
	}
);

const OverviewResponse = z.object({
	lowStockProducts: z.array(CategorizedProduct)
});

currentStore.openapi(
	createRoute({
		method: 'get',
		path: '/overview',
		responses: { 200: json(OverviewResponse, 'What needs attention') }
	}),
	async c => {
		const lowStockProducts = await c.var.prisma.product.findMany({
			where: {
				storeId: c.var.storeId!,
				quantity: { lt: 5 },
				status: { not: ProductStatus.Archived }
			},
			select: {
				...Shapes.product,
				categories: { select: Shapes.productCategory }
			}
		});

		return c.json(serialize(OverviewResponse, { lowStockProducts }), 200);
	}
);

const OrdersResponse = z.object({ orders: z.array(StoreOrder) });

currentStore.openapi(
	createRoute({
		method: 'get',
		path: '/orders',
		responses: { 200: json(OrdersResponse, "The store's orders") }
	}),
	async c => {
		const orders = await StoreLogic.getStoreOrders(
			c,
			c.var.storeId!,
			orderFiltersSchema.parse(parseNestedQuery(c.req.query())),
			{ excludePaymentPending: true }
		);
		return c.json(serialize(OrdersResponse, { orders }), 200);
	}
);

const OrderResponse = z.object({ order: OrderDetail });

currentStore.openapi(
	createRoute({
		method: 'get',
		path: '/orders/{id}',
		request: { params: idParams },
		responses: { 200: json(OrderResponse, 'An order') }
	}),
	async c => {
		const order = await OrderLogic.getOrderById(c, c.req.valid('param').id);
		return c.json(serialize(OrderResponse, { order }), 200);
	}
);

const ManagersResponse = z.object({
	managers: z.array(StoreManagerWithUser)
});

currentStore.openapi(
	createRoute({
		method: 'get',
		path: '/managers',
		responses: { 200: json(ManagersResponse, "The store's managers") }
	}),
	async c => {
		const query = hydrateQuery(c.req.query(), {
			allowedFields: ['createdAt', 'managerId'],
			allowedOrderBy: ['createdAt']
		});
		const managers = await StoreLogic.getStoreManagers(
			c,
			c.var.storeId!,
			query
		);
		return c.json(serialize(ManagersResponse, { managers }), 200);
	}
);

const CustomerResponse = z.object({ user: StoreCustomer });

currentStore.openapi(
	createRoute({
		method: 'get',
		path: '/customers/{id}',
		request: { params: idParams },
		responses: {
			200: json(CustomerResponse, 'A customer and their orders here')
		}
	}),
	async c => {
		const user = await StoreLogic.getStoreCustomer(
			c,
			c.var.storeId!,
			c.req.valid('param').id
		);
		return c.json(serialize(CustomerResponse, { user }), 200);
	}
);

const ProductResponse = z.object({ product: Product });
const CategorizedProductResponse = z.object({ product: CategorizedProduct });

currentStore.openapi(
	createRoute({
		method: 'post',
		path: '/products',
		request: { body: body(Schemas.storeCreateProductBodySchema) },
		responses: { 200: json(ProductResponse, 'The new product') }
	}),
	async c => {
		const { name, description, unitPrice, quantity } = c.req.valid('json');

		const product = await ProductLogic.createProduct(c, {
			name,
			description,
			unitPrice,
			quantity,
			storeId: c.var.storeId!
		});
		return c.json(serialize(ProductResponse, { product }), 200);
	}
);

currentStore.openapi(
	createRoute({
		method: 'put',
		path: '/products/{id}',
		request: {
			params: idParams,
			body: body(Schemas.storeUpdateProductBodySchema)
		},
		responses: { 200: json(ProductResponse, 'The updated product') }
	}),
	async c => {
		const product = await ProductLogic.updateProduct(c, {
			productId: c.req.valid('param').id,
			...c.req.valid('json')
		});
		return c.json(serialize(ProductResponse, { product }), 200);
	}
);

currentStore.openapi(
	createRoute({
		method: 'put',
		path: '/products/{id}/categories',
		request: {
			params: idParams,
			body: body(Schemas.updateProductCategoriesBodySchema)
		},
		responses: {
			200: json(CategorizedProductResponse, 'The recategorised product')
		}
	}),
	async c => {
		const { add, remove } = c.req.valid('json');

		const product = await ProductLogic.updateProductCategories(c, {
			productId: c.req.valid('param').id,
			addCategoryIds: add,
			removeCategoryIds: remove
		});
		return c.json(serialize(CategorizedProductResponse, { product }), 200);
	}
);

currentStore.openapi(
	createRoute({
		method: 'put',
		path: '/orders/{id}',
		request: {
			params: idParams,
			body: body(Schemas.updateOrderStatusBodySchema)
		},
		responses: { 200: json(OrderResponse, 'The updated order') }
	}),
	async c => {
		const order = await OrderLogic.updateOrderStatus(c, {
			orderId: c.req.valid('param').id,
			status: c.req.valid('json').status
		});
		return c.json(serialize(OrderResponse, { order }), 200);
	}
);

const BalanceResponse = z.object({ balance: StoreBalance });

currentStore.openapi(
	createRoute({
		method: 'get',
		path: '/balance',
		responses: { 200: json(BalanceResponse, "The store's balance") }
	}),
	async c => {
		const balance = await TransactionLogic.getStoreBalance(c, c.var.storeId!);
		return c.json(serialize(BalanceResponse, { balance }), 200);
	}
);

const payoutLimiter = rateLimit({
	prefix: 'payouts',
	windowSec: 60,
	limit: 5,
	keyGenerator: c => c.var.storeId ?? c.var.auth?.id ?? 'anon'
});

const TransactionResponse = z.object({ transaction: Transaction });

currentStore.openapi(
	createRoute({
		method: 'post',
		path: '/payouts',
		middleware: [payoutLimiter] as const,
		request: { body: body(Schemas.createPayoutBodySchema) },
		responses: { 201: json(TransactionResponse, 'The requested payout') }
	}),
	async c => {
		const { amount, payoutAccountId } = c.req.valid('json');

		const transaction = await TransactionLogic.createPayoutTransaction(c, {
			amount,
			payoutAccountId
		});
		return c.json(serialize(TransactionResponse, { transaction }), 201);
	}
);

const payoutAccountLimiter = rateLimit({
	prefix: 'payout-accounts',
	windowSec: 60,
	limit: 10,
	keyGenerator: c => c.var.storeId ?? c.var.auth?.id ?? 'anon'
});

const PayoutAccountsResponse = z.object({
	payoutAccounts: z.array(PayoutAccount)
});
const PayoutAccountResponse = z.object({ payoutAccount: PayoutAccount });
const RemovedResponse = z.object({ id: z.string() });

currentStore.openapi(
	createRoute({
		method: 'get',
		path: '/payout-accounts',
		responses: {
			200: json(PayoutAccountsResponse, "The store's payout accounts")
		}
	}),
	async c => {
		const payoutAccounts = await PayoutAccountLogic.listPayoutAccounts(c);
		return c.json(serialize(PayoutAccountsResponse, { payoutAccounts }), 200);
	}
);

currentStore.openapi(
	createRoute({
		method: 'post',
		path: '/payout-accounts',
		middleware: [payoutAccountLimiter] as const,
		request: { body: body(Schemas.createPayoutAccountBodySchema) },
		responses: { 201: json(PayoutAccountResponse, 'The new payout account') }
	}),
	async c => {
		const { bankAccountNumber, bankCode, label, replaceExisting } =
			c.req.valid('json');

		const payoutAccount = await PayoutAccountLogic.addPayoutAccount(c, {
			accountNumber: bankAccountNumber,
			bankCode,
			label,
			replaceExisting
		});
		return c.json(serialize(PayoutAccountResponse, { payoutAccount }), 201);
	}
);

currentStore.openapi(
	createRoute({
		method: 'post',
		path: '/payout-accounts/{id}/default',
		request: { params: idParams },
		responses: {
			200: json(PayoutAccountResponse, 'The new default payout account')
		}
	}),
	async c => {
		const payoutAccount = await PayoutAccountLogic.setDefaultPayoutAccount(
			c,
			c.req.valid('param').id
		);
		return c.json(serialize(PayoutAccountResponse, { payoutAccount }), 200);
	}
);

currentStore.openapi(
	createRoute({
		method: 'delete',
		path: '/payout-accounts/{id}',
		request: { params: idParams },
		responses: { 200: json(RemovedResponse, 'The removed payout account') }
	}),
	async c => {
		const removed = await PayoutAccountLogic.removePayoutAccount(
			c,
			c.req.valid('param').id
		);
		return c.json(serialize(RemovedResponse, removed), 200);
	}
);

currentStore.openapi(
	createRoute({
		method: 'post',
		path: '/verify-bank-account',
		request: { body: body(Schemas.verifyBankAccountBodySchema) },
		responses: {
			200: json(VerifyBankAccountResponse, 'The name on the account')
		}
	}),
	async c => {
		const { bankAccountNumber, bankCode } = c.req.valid('json');

		const { data } = await resolveAccountNumber({
			accountNumber: bankAccountNumber,
			bankCode
		});

		return c.json(
			{ accountNumber: data.account_number, accountName: data.account_name },
			200
		);
	}
);

const TransactionsResponse = z.object({
	transactions: z.array(StoreTransaction)
});

currentStore.openapi(
	createRoute({
		method: 'get',
		path: '/transactions',
		responses: { 200: json(TransactionsResponse, "The store's transactions") }
	}),
	async c => {
		if (!c.var.storeId) {
			throw new HTTPException(400, { message: 'Store context required' });
		}

		const query = c.req.query();

		const transactions = await TransactionLogic.getStoreTransactions(
			c,
			c.var.storeId,
			{
				type: query.type as TransactionType | undefined,
				status: query.status as TransactionStatus | undefined,
				from: query.from as string | undefined,
				to: query.to as string | undefined,
				limit: query.limit ? parseInt(query.limit as string, 10) : undefined,
				offset: query.offset ? parseInt(query.offset as string, 10) : undefined
			}
		);
		return c.json(serialize(TransactionsResponse, { transactions }), 200);
	}
);

const TransactionDetailResponse = z.object({ transaction: TransactionDetail });

currentStore.openapi(
	createRoute({
		method: 'get',
		path: '/transactions/{id}',
		request: { params: idParams },
		responses: { 200: json(TransactionDetailResponse, 'A transaction') }
	}),
	async c => {
		const transaction = await TransactionLogic.getTransactionById(
			c,
			c.req.valid('param').id
		);
		return c.json(serialize(TransactionDetailResponse, { transaction }), 200);
	}
);

const CategoriesResponse = z.object({
	categories: z.array(StoreProductCategory)
});
const CategoryResponse = z.object({ category: StoreProductCategory });

currentStore.openapi(
	createRoute({
		method: 'get',
		path: '/categories',
		responses: { 200: json(CategoriesResponse, "The store's categories") }
	}),
	async c => {
		const categories = await ProductLogic.getStoreProductCategories(
			c,
			c.var.storeId!
		);
		return c.json(serialize(CategoriesResponse, { categories }), 200);
	}
);

currentStore.openapi(
	createRoute({
		method: 'post',
		path: '/categories',
		request: { body: body(Schemas.createCategoryBodySchema) },
		responses: { 201: json(CategoryResponse, 'The new category') }
	}),
	async c => {
		const { name, description } = c.req.valid('json');

		const category = await ProductLogic.createStoreProductCategory(c, {
			name,
			description
		});
		return c.json(serialize(CategoryResponse, { category }), 201);
	}
);

currentStore.openapi(
	createRoute({
		method: 'put',
		path: '/categories/{id}',
		request: {
			params: idParams,
			body: body(Schemas.updateCategoryBodySchema)
		},
		responses: { 200: json(CategoryResponse, 'The updated category') }
	}),
	async c => {
		const { name, description } = c.req.valid('json');

		const category = await ProductLogic.updateStoreProductCategory(c, {
			categoryId: c.req.valid('param').id,
			name,
			...(description === undefined ? {} : { description })
		});
		return c.json(serialize(CategoryResponse, { category }), 200);
	}
);

currentStore.openapi(
	createRoute({
		method: 'delete',
		path: '/categories/{id}',
		request: { params: idParams },
		responses: noContent
	}),
	async c => {
		await ProductLogic.deleteStoreProductCategory(c, {
			categoryId: c.req.valid('param').id
		});
		return c.body(null, 204);
	}
);

const AddressesResponse = z.object({ addresses: z.array(Address) });
const AddressResponse = z.object({ address: Address });

currentStore.openapi(
	createRoute({
		method: 'get',
		path: '/addresses',
		responses: { 200: json(AddressesResponse, "The store's addresses") }
	}),
	async c => {
		const addresses = await AddressLogic.getStoreAddresses(c);
		return c.json(serialize(AddressesResponse, { addresses }), 200);
	}
);

currentStore.openapi(
	createRoute({
		method: 'post',
		path: '/addresses',
		request: { body: body(Schemas.createAddressBodySchema) },
		responses: { 201: json(AddressResponse, 'The new address') }
	}),
	async c => {
		const address = await AddressLogic.createStoreAddress(
			c,
			c.req.valid('json')
		);
		return c.json(serialize(AddressResponse, { address }), 201);
	}
);

currentStore.openapi(
	createRoute({
		method: 'put',
		path: '/addresses/{id}',
		request: {
			params: idParams,
			body: body(Schemas.updateAddressBodySchema)
		},
		responses: { 200: json(AddressResponse, 'The updated address') }
	}),
	async c => {
		const address = await AddressLogic.editStoreAddress(
			c,
			c.req.valid('param').id,
			c.req.valid('json')
		);
		return c.json(serialize(AddressResponse, { address }), 200);
	}
);

currentStore.openapi(
	createRoute({
		method: 'delete',
		path: '/addresses/{id}',
		request: { params: idParams },
		responses: noContent
	}),
	async c => {
		await AddressLogic.deleteStoreAddress(c, c.req.valid('param').id);
		return c.body(null, 204);
	}
);

export default currentStore;
