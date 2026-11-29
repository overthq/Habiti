import type { components, paths } from './openapi.gen';

// Generated from the API's OpenAPI document (`bun run --cwd api openapi`).
type Schemas = components['schemas'];

type JsonBody<Response> = Response extends {
	content: { 'application/json': infer Body };
}
	? Body
	: never;

// The JSON body of a route's success response.
export type ResponseOf<
	Path extends keyof paths,
	Method extends keyof paths[Path]
> = paths[Path][Method] extends { responses: infer Responses }
	? JsonBody<Responses[keyof Responses & (200 | 201)]>
	: never;

// ─── Enums ──────────────────────────────────────────────────────────────────

export const OrderStatus = {
	Pending: 'Pending',
	ReadyForPickup: 'ReadyForPickup',
	Cancelled: 'Cancelled',
	Completed: 'Completed',
	PaymentPending: 'PaymentPending'
} as const;
export type OrderStatus = (typeof OrderStatus)[keyof typeof OrderStatus];

export const ProductStatus = {
	Active: 'Active',
	Draft: 'Draft',
	Archived: 'Archived'
} as const;
export type ProductStatus = (typeof ProductStatus)[keyof typeof ProductStatus];

export const TransactionType = {
	Revenue: 'Revenue',
	Payout: 'Payout',
	SubscriptionFee: 'SubscriptionFee',
	Adjustment: 'Adjustment',
	Refund: 'Refund'
} as const;
export type TransactionType =
	(typeof TransactionType)[keyof typeof TransactionType];

export const TransactionStatus = {
	Processing: 'Processing',
	Success: 'Success',
	Failure: 'Failure'
} as const;
export type TransactionStatus =
	(typeof TransactionStatus)[keyof typeof TransactionStatus];

export const PushTokenType = {
	Shopper: 'Shopper',
	Merchant: 'Merchant'
} as const;
export type PushTokenType = (typeof PushTokenType)[keyof typeof PushTokenType];

// ─── Models ─────────────────────────────────────────────────────────────────

export type User = Schemas['User'];
export type PublicUser = Schemas['PublicUser'];
export type CurrentUser = Schemas['CurrentUser'];
export type Store = Schemas['Store'];
export type AdminStore = Schemas['AdminStore'];
export type Image = Schemas['Image'];
export type AdminImage = Schemas['AdminImage'];
export type Product = Schemas['Product'];
export type AdminProduct = Schemas['AdminProduct'];
export type Order = Schemas['Order'];
export type Cart = Schemas['Cart'];
export type CartProduct = Schemas['CartProduct'];
export type WatchlistProduct = Schemas['WatchlistProduct'];
export type StoreManager = Schemas['StoreManager'];
export type StoreFollower = Schemas['StoreFollower'];
export type Card = Schemas['Card'];
export type StoreProductCategory = Schemas['StoreProductCategory'];
export type ProductCategory = Schemas['ProductCategory'];
export type ProductReview = Schemas['ProductReview'];
export type Address = Schemas['Address'];
export type UserPushToken = Schemas['UserPushToken'];
export type Transaction = Schemas['Transaction'];
export type PayoutAccount = Schemas['PayoutAccount'];
export type Session = Schemas['Session'];
export type AdminSession = Schemas['AdminSession'];
export type StoreBalance = Schemas['StoreBalance'];
export type Credit = Schemas['Credit'];
export type UploadedImage = Schemas['UploadedImage'];

export type OrderProduct = Omit<OrderItem, 'product'>;

// ─── With relations ─────────────────────────────────────────────────────────

export type CategorizedProduct = Schemas['CategorizedProduct'];
export type StoreDetail = Schemas['StoreDetail'];
export type AdminStoreDetail = Schemas['AdminStoreDetail'];
export type ProductDetail = Schemas['ProductDetail'];
export type AdminProductDetail = Schemas['AdminProductDetail'];
export type AdminListedProduct = Schemas['AdminListedProduct'];
export type FeaturedProduct = Schemas['FeaturedProduct'];
export type StoreWithAddresses = Schemas['StoreWithAddresses'];
export type WatchlistItem = Schemas['WatchlistItem'];
export type CartItem = Schemas['CartItem'];
export type UserCart = Schemas['UserCart'];
export type CartDetail = Schemas['CartDetail'];
export type OrderItem = Schemas['OrderItem'];
export type UserOrder = Schemas['UserOrder'];
export type OrderDetail = Schemas['OrderDetail'];
export type AdminOrderDetail = Schemas['AdminOrderDetail'];
export type StoreOrder = Schemas['StoreOrder'];
export type AdminStoreOrder = Schemas['AdminStoreOrder'];
export type AdminOrder = Schemas['AdminOrder'];
export type StoreManagerWithUser = Schemas['StoreManagerWithUser'];
export type AdminStoreManager = Schemas['AdminStoreManager'];
export type ManagedStore = Schemas['ManagedStore'];
export type StoreTransaction = Schemas['StoreTransaction'];
export type TransactionDetail = Schemas['TransactionDetail'];
export type StoreCustomer = Schemas['StoreCustomer'];

// ─── Responses ──────────────────────────────────────────────────────────────

export type Message = Schemas['Message'];
export type SessionTokens = Schemas['SessionTokens'];
export type SignInResponse = Schemas['SignInResponse'];
export type StoreViewerContext = Schemas['StoreViewerContext'];
export type GetStoreResponse = Schemas['GetStoreResponse'];
export type AdminGetStoreResponse = Schemas['AdminGetStoreResponse'];
export type ProductViewerContext = Schemas['ProductViewerContext'];
export type GetProductResponse = Schemas['GetProductResponse'];
export type AdminGetProductResponse = Schemas['AdminGetProductResponse'];
export type GetCartResponse = Schemas['GetCartResponse'];
export type CardAuthorization = Schemas['CardAuthorization'];
export type CreateOrderResponse = Schemas['CreateOrderResponse'];
export type LandingHighlightsResponse = Schemas['LandingHighlightsResponse'];
export type VerifyBankAccountResponse = Schemas['VerifyBankAccountResponse'];
export type AdminOverview = Schemas['AdminOverview'];
export type BulkActionResponse = Schemas['BulkActionResponse'];

// ─── Request bodies ─────────────────────────────────────────────────────────

export type RegisterBody = Schemas['RegisterBody'];
export type LoginBody = Schemas['LoginBody'];
export type VerifyCodeBody = Schemas['VerifyCodeBody'];
export type AppleSignInBody = Schemas['AppleSignInBody'];
export type RefreshSessionBody = Schemas['RefreshSessionBody'];
export type LogoutBody = Schemas['LogoutBody'];
export type SwitchStoreBody = Schemas['SwitchStoreBody'];
export type UpdateCurrentUserBody = Schemas['UpdateCurrentUserBody'];
export type AddressBody = Schemas['AddressBody'];
export type AddToCartBody = Schemas['AddToCartBody'];
export type UpdateCartProductBody = Schemas['UpdateCartProductBody'];
export type CreateOrderBody = Schemas['CreateOrderBody'];
export type AuthorizeCardBody = Schemas['AuthorizeCardBody'];
export type AddToWatchlistBody = Schemas['AddToWatchlistBody'];
export type SavePushTokenBody = Schemas['SavePushTokenBody'];
export type DeletePushTokenBody = Schemas['DeletePushTokenBody'];
export type CreateReviewBody = Schemas['CreateReviewBody'];
export type CreateStoreBody = Schemas['CreateStoreBody'];
export type UpdateStoreBody = Schemas['UpdateStoreBody'];
export type CreateProductBody = Schemas['CreateProductBody'];
export type UpdateProductBody = Schemas['UpdateProductBody'];
export type UpdateProductCategoriesBody =
	Schemas['UpdateProductCategoriesBody'];
export type CategoryBody = Schemas['CategoryBody'];
export type UpdateCategoryBody = Schemas['UpdateCategoryBody'];
export type UpdateOrderBody = Schemas['UpdateOrderBody'];
export type CreatePayoutBody = Schemas['CreatePayoutBody'];
export type CreatePayoutAccountBody = Schemas['CreatePayoutAccountBody'];
export type VerifyBankAccountBody = Schemas['VerifyBankAccountBody'];
export type AdminLoginBody = Schemas['AdminLoginBody'];
export type AdminCreateStoreBody = Schemas['AdminCreateStoreBody'];
export type AdminUpdateStoreBody = Schemas['AdminUpdateStoreBody'];
export type AdminCreateProductBody = Schemas['AdminCreateProductBody'];
export type AdminUpdateProductBody = Schemas['AdminUpdateProductBody'];
export type AdminUpdateUserBody = Schemas['AdminUpdateUserBody'];
export type AdminUpdateOrderBody = Schemas['AdminUpdateOrderBody'];
export type AdminWithdrawCreditBody = Schemas['AdminWithdrawCreditBody'];
export type UpdateTransactionBody = Schemas['UpdateTransactionBody'];
export type BulkIdsBody = Schemas['BulkIdsBody'];
export type BulkUserUpdateBody = Schemas['BulkUserUpdateBody'];
export type BulkOrderUpdateBody = Schemas['BulkOrderUpdateBody'];
export type BulkProductUpdateBody = Schemas['BulkProductUpdateBody'];
export type BulkStoreUpdateBody = Schemas['BulkStoreUpdateBody'];

// ─── Filters ────────────────────────────────────────────────────────────────

type SortOrder = 'asc' | 'desc';

export interface ProductFilters {
	search?: string;
	categoryId?: string;
	storeId?: string;
	status?: ProductStatus;
	inStock?: boolean;
	minPrice?: number;
	maxPrice?: number;
	orderBy?: Partial<
		Record<
			'unitPrice' | 'quantity' | 'name' | 'createdAt' | 'updatedAt',
			SortOrder
		>
	>;
}

export interface OrderFilters {
	search?: string;
	status?: OrderStatus;
	storeId?: string;
	userId?: string;
	minTotal?: number;
	maxTotal?: number;
	dateFrom?: string;
	dateTo?: string;
	orderBy?: Partial<Record<'total' | 'createdAt' | 'updatedAt', SortOrder>>;
}

export interface UserFilters {
	search?: string;
	suspended?: boolean;
	isAnonymous?: boolean;
	orderBy?: Partial<
		Record<'name' | 'email' | 'createdAt' | 'updatedAt', SortOrder>
	>;
}

export interface StoreFilters {
	search?: string;
	unlisted?: boolean;
}

export interface TransactionFilters {
	type?: TransactionType;
	status?: TransactionStatus;
	from?: string;
	to?: string;
	limit?: number;
	offset?: number;
}
