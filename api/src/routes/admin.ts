import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { HTTPException } from 'hono/http-exception';

import type { AppEnv } from '../types/hono';
import { zodHook } from '../utils/validation';
import { isAdmin } from '../middleware/auth';
import { rateLimit, composeRateLimits } from '../middleware/rateLimit';
import {
	hydrateQuery,
	orderFiltersSchema,
	parseNestedQuery,
	productFiltersSchema,
	userFiltersSchema
} from '../utils/queries';
import { env } from '../config/env';
import { TransactionStatus, TransactionType } from '../generated/prisma/client';
import * as AdminLogic from '../core/logic/admin';
import * as AuthLogic from '../core/logic/auth';
import * as StoreLogic from '../core/logic/stores';
import * as ProductLogic from '../core/logic/products';
import * as UserLogic from '../core/logic/users';
import * as OrderLogic from '../core/logic/orders';
import * as TransactionLogic from '../core/logic/transactions';
import * as PayoutAccountLogic from '../core/logic/payoutAccounts';
import { LogicError, LogicErrorCode } from '../core/logic/errors';
import { resolveAccountNumber } from '../core/payments';
import * as Schemas from '../core/validations/rest';
import {
	AdminGetProductResponse,
	AdminGetStoreResponse,
	AdminListedProduct,
	AdminOrder,
	AdminOrderDetail,
	AdminOverview,
	AdminProduct,
	AdminSession,
	AdminStore,
	AdminStoreManager,
	AdminStoreOrder,
	body,
	BulkActionResponse,
	Credit,
	idParams,
	json,
	ManagedStore,
	Message,
	noContent,
	PayoutAccount,
	ProductReview,
	serialize,
	serializeAdmin,
	Session,
	StoreTransaction,
	Transaction,
	User,
	VerifyBankAccountResponse
} from '../core/validations/responses';

const admin = new OpenAPIHono<AppEnv>({ defaultHook: zodHook });

const adminIpLimiter = rateLimit({
	prefix: 'admin:ip',
	windowSec: 60,
	limit: 10
});

const adminIdentityLimiter = (prefix: string) =>
	rateLimit({
		prefix,
		windowSec: 60,
		limit: 5,
		keyGenerator: async c => {
			try {
				const body = await c.req.raw.clone().json();
				const email =
					typeof body?.email === 'string' ? body.email.toLowerCase() : null;
				if (email) return `email:${email}`;
			} catch {
				// fall through
			}
			const forwarded = c.req.header('x-forwarded-for');
			return forwarded ? forwarded.split(',')[0]!.trim() : 'anon';
		}
	});

const setAdminRefreshCookie = (
	c: Parameters<typeof setCookie>[0],
	token: string
) =>
	setCookie(c, 'adminRefreshToken', token, {
		httpOnly: true,
		secure: env.NODE_ENV === 'production',
		sameSite: 'Strict',
		path: '/'
	});

const LoginResponse = z.object({
	accessToken: z.string(),
	adminId: z.string()
});

admin.openapi(
	createRoute({
		method: 'post',
		path: '/login',
		middleware: [
			composeRateLimits(adminIpLimiter, adminIdentityLimiter('admin:login'))
		] as const,
		request: { body: body(Schemas.adminLoginBodySchema) },
		responses: { 200: json(LoginResponse, 'A new admin session') }
	}),
	async c => {
		const { email, password } = c.req.valid('json');

		const result = await AdminLogic.adminLogin(c, {
			email,
			password,
			userAgent: c.req.header('user-agent'),
			ipAddress: c.req.header('x-forwarded-for') ?? undefined
		});

		setAdminRefreshCookie(c, result.refreshToken);

		return c.json(serialize(LoginResponse, result), 200);
	}
);

const AccessTokenResponse = z.object({ accessToken: z.string() });

admin.openapi(
	createRoute({
		method: 'post',
		path: '/refresh',
		middleware: [adminIpLimiter] as const,
		responses: { 200: json(AccessTokenResponse, 'A new access token') }
	}),
	async c => {
		const body = await c.req.json().catch(() => ({}));
		const refreshToken = getCookie(c, 'adminRefreshToken') || body.refreshToken;

		if (!refreshToken) {
			throw new HTTPException(401, { message: 'Refresh token required' });
		}

		const tokens = await AuthLogic.rotateAdminRefreshToken(c, refreshToken);

		setAdminRefreshCookie(c, tokens.refreshToken);

		return c.json({ accessToken: tokens.accessToken }, 200);
	}
);

admin.openapi(
	createRoute({
		method: 'post',
		path: '/logout',
		responses: { 200: json(Message, 'The session was revoked') }
	}),
	async c => {
		const body = await c.req.json().catch(() => ({}));
		const refreshToken = getCookie(c, 'adminRefreshToken') || body.refreshToken;

		if (refreshToken) {
			await AuthLogic.revokeAdminRefreshToken(c, refreshToken);
		}

		deleteCookie(c, 'adminRefreshToken', { path: '/' });
		return c.json({ message: 'Logged out' }, 200);
	}
);

// Protected admin routes (all require isAdmin)
admin.use('*', isAdmin);

const AdminSessionsResponse = z.object({ sessions: z.array(AdminSession) });

admin.openapi(
	createRoute({
		method: 'get',
		path: '/sessions',
		responses: {
			200: json(AdminSessionsResponse, "The admin's active sessions")
		}
	}),
	async c => {
		const sessions = await AdminLogic.getAdminSessions(c);
		return c.json(serialize(AdminSessionsResponse, { sessions }), 200);
	}
);

admin.openapi(
	createRoute({
		method: 'delete',
		path: '/sessions/{id}',
		request: { params: idParams },
		responses: { 200: json(Message, 'The session was revoked') }
	}),
	async c => {
		await AdminLogic.revokeAdminSession(c, c.req.valid('param').id);
		return c.json({ message: 'Session revoked' }, 200);
	}
);

admin.openapi(
	createRoute({
		method: 'get',
		path: '/overview',
		responses: { 200: json(AdminOverview, 'Platform totals') }
	}),
	async c => {
		const overview = await AdminLogic.getAdminOverview(c);
		return c.json(serialize(AdminOverview, overview), 200);
	}
);

const adminStoreFields = [
	'unlisted',
	'createdAt',
	'orderCount',
	'realizedRevenue',
	'unrealizedRevenue',
	'paidOut'
] as const;
const adminStoreOrderBy = [
	'createdAt',
	'orderCount',
	'realizedRevenue',
	'unrealizedRevenue',
	'paidOut'
] as const;

const bulkRoute = <Body extends z.ZodType>(
	method: 'post' | 'delete',
	path: string,
	schema: Body
) =>
	createRoute({
		method,
		path,
		request: { body: body(schema) },
		responses: { 200: json(BulkActionResponse, 'How many rows changed') }
	});

// Bulk routes are registered before the `/{id}` routes below: this router
// matches in registration order, so `/stores/{id}` would otherwise swallow
// `/stores/bulk`.
admin.openapi(
	bulkRoute('post', '/users/bulk', Schemas.bulkUserUpdateSchema),
	async c => {
		const { ids, field, value } = c.req.valid('json');
		const result = await AdminLogic.bulkUpdateUsers(c, ids, field, value);
		return c.json(result, 200);
	}
);

admin.openapi(
	bulkRoute('delete', '/users/bulk', Schemas.bulkIdsSchema),
	async c => {
		const result = await AdminLogic.bulkDeleteUsers(c, c.req.valid('json').ids);
		return c.json(result, 200);
	}
);

admin.openapi(
	bulkRoute('post', '/orders/bulk', Schemas.bulkOrderUpdateSchema),
	async c => {
		const { ids, field, value } = c.req.valid('json');
		const result = await AdminLogic.bulkUpdateOrders(c, ids, field, value);
		return c.json(result, 200);
	}
);

admin.openapi(
	bulkRoute('delete', '/orders/bulk', Schemas.bulkIdsSchema),
	async c => {
		const result = await AdminLogic.bulkDeleteOrders(
			c,
			c.req.valid('json').ids
		);
		return c.json(result, 200);
	}
);

admin.openapi(
	bulkRoute('post', '/products/bulk', Schemas.bulkProductUpdateSchema),
	async c => {
		const { ids, field, value } = c.req.valid('json');
		const result = await AdminLogic.bulkUpdateProducts(c, ids, field, value);
		return c.json(result, 200);
	}
);

admin.openapi(
	bulkRoute('delete', '/products/bulk', Schemas.bulkIdsSchema),
	async c => {
		const result = await AdminLogic.bulkDeleteProducts(
			c,
			c.req.valid('json').ids
		);
		return c.json(result, 200);
	}
);

admin.openapi(
	bulkRoute('post', '/stores/bulk', Schemas.bulkStoreUpdateSchema),
	async c => {
		const { ids, field, value } = c.req.valid('json');
		const result = await AdminLogic.bulkUpdateStores(c, ids, field, value);
		return c.json(result, 200);
	}
);

admin.openapi(
	bulkRoute('delete', '/stores/bulk', Schemas.bulkIdsSchema),
	async c => {
		const result = await AdminLogic.bulkDeleteStores(
			c,
			c.req.valid('json').ids
		);
		return c.json(result, 200);
	}
);

const StoresResponse = z.object({ stores: z.array(AdminStore) });
const StoreResponse = z.object({ store: AdminStore });

admin.openapi(
	createRoute({
		method: 'get',
		path: '/stores',
		responses: { 200: json(StoresResponse, 'Every store') }
	}),
	async c => {
		const query = hydrateQuery(c.req.query(), {
			allowedFields: adminStoreFields,
			allowedOrderBy: adminStoreOrderBy
		});

		const search = c.req.query('search');
		const unlisted = c.req.query('unlisted');

		const stores = await StoreLogic.getStores(c, {
			...query,
			where: {
				...query.where,
				...(search ? { name: { contains: search, mode: 'insensitive' } } : {}),
				...(unlisted === 'true' || unlisted === 'false'
					? { unlisted: unlisted === 'true' }
					: {})
			}
		});

		return c.json(serializeAdmin(StoresResponse, { stores }), 200);
	}
);

admin.openapi(
	createRoute({
		method: 'post',
		path: '/stores',
		request: { body: body(Schemas.adminCreateStoreSchema) },
		responses: { 201: json(StoreResponse, 'The new store') }
	}),
	async c => {
		const store = await StoreLogic.adminCreateStore(c, c.req.valid('json'));
		return c.json(serializeAdmin(StoreResponse, { store }), 201);
	}
);

const ManagersResponse = z.object({ managers: z.array(AdminStoreManager) });

admin.openapi(
	createRoute({
		method: 'get',
		path: '/stores/{id}/managers',
		request: { params: idParams },
		responses: { 200: json(ManagersResponse, "A store's managers") }
	}),
	async c => {
		const query = hydrateQuery(c.req.query(), {
			allowedFields: ['createdAt', 'managerId'],
			allowedOrderBy: ['createdAt']
		});
		const managers = await StoreLogic.getStoreManagers(
			c,
			c.req.valid('param').id,
			query
		);
		return c.json(serializeAdmin(ManagersResponse, { managers }), 200);
	}
);

const TransactionsResponse = z.object({
	transactions: z.array(StoreTransaction)
});

admin.openapi(
	createRoute({
		method: 'get',
		path: '/stores/{id}/transactions',
		request: { params: idParams },
		responses: { 200: json(TransactionsResponse, "A store's transactions") }
	}),
	async c => {
		const query = c.req.query();

		const transactions = await TransactionLogic.getStoreTransactions(
			c,
			c.req.valid('param').id,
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

const StoreOrdersResponse = z.object({ orders: z.array(AdminStoreOrder) });

admin.openapi(
	createRoute({
		method: 'get',
		path: '/stores/{id}/orders',
		request: { params: idParams },
		responses: { 200: json(StoreOrdersResponse, "A store's orders") }
	}),
	async c => {
		const filters = orderFiltersSchema.parse(parseNestedQuery(c.req.query()));
		const orders = await StoreLogic.getStoreOrders(
			c,
			c.req.valid('param').id,
			filters
		);
		return c.json(serializeAdmin(StoreOrdersResponse, { orders }), 200);
	}
);

const ProductsResponse = z.object({ products: z.array(AdminProduct) });

admin.openapi(
	createRoute({
		method: 'get',
		path: '/stores/{id}/products',
		request: { params: idParams },
		responses: { 200: json(ProductsResponse, "A store's products") }
	}),
	async c => {
		const filters = productFiltersSchema.parse(parseNestedQuery(c.req.query()));
		const products = await StoreLogic.getStoreProducts(
			c,
			c.req.valid('param').id,
			filters
		);

		if (!products) {
			throw new HTTPException(404, { message: 'Store not found' });
		}

		return c.json(serializeAdmin(ProductsResponse, { products }), 200);
	}
);

admin.openapi(
	createRoute({
		method: 'get',
		path: '/stores/{id}',
		request: { params: idParams },
		responses: { 200: json(AdminGetStoreResponse, 'A store') }
	}),
	async c => {
		const result = await StoreLogic.getStoreById(c, c.req.valid('param').id);
		return c.json(serializeAdmin(AdminGetStoreResponse, result), 200);
	}
);

admin.openapi(
	createRoute({
		method: 'put',
		path: '/stores/{id}',
		request: {
			params: idParams,
			body: body(Schemas.adminUpdateStoreBodySchema)
		},
		responses: { 200: json(StoreResponse, 'The updated store') }
	}),
	async c => {
		const store = await StoreLogic.updateStore(c, {
			storeId: c.req.valid('param').id,
			...c.req.valid('json')
		});
		return c.json(serializeAdmin(StoreResponse, { store }), 200);
	}
);

admin.openapi(
	createRoute({
		method: 'delete',
		path: '/stores/{id}',
		request: { params: idParams },
		responses: { 200: json(Message, 'The store was deleted') }
	}),
	async c => {
		await StoreLogic.adminDeleteStore(c, c.req.valid('param').id);
		return c.json({ message: 'Store deleted' }, 200);
	}
);

const adminPayoutAccountLimiter = rateLimit({
	prefix: 'admin:payout-accounts',
	windowSec: 60,
	limit: 10,
	keyGenerator: c => c.var.auth?.id ?? 'anon'
});

const PayoutAccountsResponse = z.object({
	payoutAccounts: z.array(PayoutAccount)
});
const PayoutAccountResponse = z.object({ payoutAccount: PayoutAccount });
const RemovedResponse = z.object({ id: z.string() });
const payoutAccountParams = z.object({ id: z.string(), accountId: z.string() });

admin.openapi(
	createRoute({
		method: 'get',
		path: '/stores/{id}/payout-accounts',
		request: { params: idParams },
		responses: {
			200: json(PayoutAccountsResponse, "A store's payout accounts")
		}
	}),
	async c => {
		const payoutAccounts = await PayoutAccountLogic.listPayoutAccounts(
			c,
			c.req.valid('param').id
		);
		return c.json(serialize(PayoutAccountsResponse, { payoutAccounts }), 200);
	}
);

admin.openapi(
	createRoute({
		method: 'post',
		path: '/stores/{id}/payout-accounts',
		middleware: [adminPayoutAccountLimiter] as const,
		request: {
			params: idParams,
			body: body(Schemas.createPayoutAccountBodySchema)
		},
		responses: { 201: json(PayoutAccountResponse, 'The new payout account') }
	}),
	async c => {
		const { bankAccountNumber, bankCode, label, replaceExisting } =
			c.req.valid('json');

		const payoutAccount = await PayoutAccountLogic.addPayoutAccount(c, {
			storeId: c.req.valid('param').id,
			accountNumber: bankAccountNumber,
			bankCode,
			label,
			replaceExisting
		});
		return c.json(serialize(PayoutAccountResponse, { payoutAccount }), 201);
	}
);

admin.openapi(
	createRoute({
		method: 'post',
		path: '/stores/{id}/payout-accounts/{accountId}/default',
		request: { params: payoutAccountParams },
		responses: {
			200: json(PayoutAccountResponse, 'The new default payout account')
		}
	}),
	async c => {
		const { id, accountId } = c.req.valid('param');

		const payoutAccount = await PayoutAccountLogic.setDefaultPayoutAccount(
			c,
			accountId,
			id
		);
		return c.json(serialize(PayoutAccountResponse, { payoutAccount }), 200);
	}
);

admin.openapi(
	createRoute({
		method: 'delete',
		path: '/stores/{id}/payout-accounts/{accountId}',
		request: { params: payoutAccountParams },
		responses: { 200: json(RemovedResponse, 'The removed payout account') }
	}),
	async c => {
		const { id, accountId } = c.req.valid('param');

		const removed = await PayoutAccountLogic.removePayoutAccount(
			c,
			accountId,
			id
		);
		return c.json(serialize(RemovedResponse, removed), 200);
	}
);

admin.openapi(
	createRoute({
		method: 'post',
		path: '/verify-bank-account',
		middleware: [adminPayoutAccountLimiter] as const,
		request: { body: body(Schemas.verifyBankAccountBodySchema) },
		responses: {
			200: json(VerifyBankAccountResponse, 'The name on the account')
		}
	}),
	async c => {
		const { bankAccountNumber, bankCode } = c.req.valid('json');

		const resolved = await resolveAccountNumber({
			accountNumber: bankAccountNumber,
			bankCode
		}).catch(() => null);

		if (!resolved?.status || !resolved.data?.account_number) {
			throw new LogicError(LogicErrorCode.BankAccountVerificationFailed);
		}

		return c.json(
			{
				accountNumber: resolved.data.account_number,
				accountName: resolved.data.account_name
			},
			200
		);
	}
);

const ListedProductsResponse = z.object({
	products: z.array(AdminListedProduct)
});

admin.openapi(
	createRoute({
		method: 'get',
		path: '/products',
		responses: { 200: json(ListedProductsResponse, 'Every product') }
	}),
	async c => {
		const filters = productFiltersSchema.parse(parseNestedQuery(c.req.query()));
		const products = await ProductLogic.getProducts(c, filters);
		return c.json(serialize(ListedProductsResponse, { products }), 200);
	}
);

const ProductResponse = z.object({ product: AdminProduct });

admin.openapi(
	createRoute({
		method: 'post',
		path: '/products',
		request: { body: body(Schemas.createProductSchema) },
		responses: { 200: json(ProductResponse, 'The new product') }
	}),
	async c => {
		const { name, description, unitPrice, quantity, storeId } =
			c.req.valid('json');

		const product = await ProductLogic.createProduct(c, {
			name,
			description,
			unitPrice,
			quantity,
			storeId
		});
		return c.json(serializeAdmin(ProductResponse, { product }), 200);
	}
);

admin.openapi(
	createRoute({
		method: 'get',
		path: '/products/{id}',
		request: { params: idParams },
		responses: { 200: json(AdminGetProductResponse, 'A product') }
	}),
	async c => {
		const result = await ProductLogic.getProductById(
			c,
			c.req.valid('param').id
		);
		return c.json(serializeAdmin(AdminGetProductResponse, result), 200);
	}
);

admin.openapi(
	createRoute({
		method: 'put',
		path: '/products/{id}',
		request: {
			params: idParams,
			body: body(Schemas.adminUpdateProductBodySchema)
		},
		responses: { 200: json(ProductResponse, 'The updated product') }
	}),
	async c => {
		const product = await ProductLogic.updateProduct(c, {
			productId: c.req.valid('param').id,
			...c.req.valid('json')
		});
		return c.json(serializeAdmin(ProductResponse, { product }), 200);
	}
);

admin.openapi(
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

const ReviewsResponse = z.object({ reviews: z.array(ProductReview) });

admin.openapi(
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

const UsersResponse = z.object({ users: z.array(User) });
const UserResponse = z.object({ user: User });

admin.openapi(
	createRoute({
		method: 'get',
		path: '/users',
		responses: { 200: json(UsersResponse, 'Every user') }
	}),
	async c => {
		const filters = userFiltersSchema.parse(parseNestedQuery(c.req.query()));
		const users = await UserLogic.getUsers(c, filters);
		return c.json(serialize(UsersResponse, { users }), 200);
	}
);

admin.openapi(
	createRoute({
		method: 'get',
		path: '/users/{id}',
		request: { params: idParams },
		responses: { 200: json(UserResponse, 'A user') }
	}),
	async c => {
		const user = await UserLogic.getUserById(c, c.req.valid('param').id);
		return c.json(serialize(UserResponse, { user }), 200);
	}
);

const SessionsResponse = z.object({ sessions: z.array(Session) });

admin.openapi(
	createRoute({
		method: 'get',
		path: '/users/{id}/sessions',
		request: { params: idParams },
		responses: { 200: json(SessionsResponse, "A user's active sessions") }
	}),
	async c => {
		const sessions = await AdminLogic.getUserSessions(
			c,
			c.req.valid('param').id
		);
		return c.json(serialize(SessionsResponse, { sessions }), 200);
	}
);

const ManagedStoresResponse = z.object({ stores: z.array(ManagedStore) });

admin.openapi(
	createRoute({
		method: 'get',
		path: '/users/{id}/stores',
		request: { params: idParams },
		responses: { 200: json(ManagedStoresResponse, 'Stores a user manages') }
	}),
	async c => {
		const stores = await StoreLogic.getStoresByManagerId(
			c,
			c.req.valid('param').id
		);
		return c.json(serialize(ManagedStoresResponse, { stores }), 200);
	}
);

admin.openapi(
	createRoute({
		method: 'put',
		path: '/users/{id}',
		request: {
			params: idParams,
			body: body(Schemas.adminUpdateUserBodySchema)
		},
		responses: { 200: json(UserResponse, 'The updated user') }
	}),
	async c => {
		const user = await UserLogic.updateUser(c, {
			userId: c.req.valid('param').id,
			...c.req.valid('json')
		});
		return c.json(serializeAdmin(UserResponse, { user }), 200);
	}
);

const TransactionResponse = z.object({ transaction: Transaction });

admin.openapi(
	createRoute({
		method: 'patch',
		path: '/transactions/{id}',
		request: {
			params: idParams,
			body: body(Schemas.adminUpdateTransactionBodySchema)
		},
		responses: { 200: json(TransactionResponse, 'The updated payout') }
	}),
	async c => {
		const transaction = await TransactionLogic.updatePayoutTransactionStatus(
			c,
			{ transactionId: c.req.valid('param').id, ...c.req.valid('json') }
		);
		return c.json(serialize(TransactionResponse, { transaction }), 200);
	}
);

const CreditResponse = z.object({ credit: Credit });

admin.openapi(
	createRoute({
		method: 'get',
		path: '/users/{id}/credit',
		request: { params: idParams },
		responses: { 200: json(CreditResponse, "A user's store credit") }
	}),
	async c => {
		const credit = await UserLogic.getUserCredit(c, c.req.valid('param').id);
		return c.json(serialize(CreditResponse, { credit }), 200);
	}
);

admin.openapi(
	createRoute({
		method: 'post',
		path: '/users/{id}/credit-payouts',
		request: {
			params: idParams,
			body: body(Schemas.adminWithdrawCustomerCreditBodySchema)
		},
		responses: { 201: json(CreditResponse, 'The remaining credit') }
	}),
	async c => {
		const { amount, reference } = c.req.valid('json');

		const credit = await UserLogic.withdrawUserCredit(c, {
			userId: c.req.valid('param').id,
			amount,
			reference
		});
		return c.json(serialize(CreditResponse, { credit }), 201);
	}
);

const OrdersResponse = z.object({ orders: z.array(AdminOrder) });
const OrderResponse = z.object({ order: AdminOrderDetail });

admin.openapi(
	createRoute({
		method: 'get',
		path: '/orders',
		responses: { 200: json(OrdersResponse, 'Every order') }
	}),
	async c => {
		const filters = orderFiltersSchema.parse(parseNestedQuery(c.req.query()));
		const orders = await OrderLogic.getOrders(c, filters);
		return c.json(serialize(OrdersResponse, { orders }), 200);
	}
);

admin.openapi(
	createRoute({
		method: 'get',
		path: '/orders/{id}',
		request: { params: idParams },
		responses: { 200: json(OrderResponse, 'An order') }
	}),
	async c => {
		const order = await OrderLogic.getOrderById(c, c.req.valid('param').id);
		return c.json(serializeAdmin(OrderResponse, { order }), 200);
	}
);

admin.openapi(
	createRoute({
		method: 'put',
		path: '/orders/{id}',
		request: {
			params: idParams,
			body: body(Schemas.adminUpdateOrderBodySchema)
		},
		responses: { 200: json(OrderResponse, 'The updated order') }
	}),
	async c => {
		const order = await OrderLogic.updateOrderStatus(c, {
			orderId: c.req.valid('param').id,
			status: c.req.valid('json').status
		});
		return c.json(serializeAdmin(OrderResponse, { order }), 200);
	}
);

export default admin;
