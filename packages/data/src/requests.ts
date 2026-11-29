import { api } from './client';
import type {
	ResponseOf,
	AddressBody,
	AddToCartBody,
	AdminCreateProductBody,
	AdminCreateStoreBody,
	AdminLoginBody,
	AdminUpdateUserBody,
	AppleSignInBody,
	CategoryBody,
	CreateOrderBody,
	CreatePayoutAccountBody,
	CreatePayoutBody,
	CreateProductBody,
	CreateStoreBody,
	LoginBody,
	LogoutBody,
	OrderFilters,
	BulkOrderUpdateBody,
	ProductFilters,
	BulkProductUpdateBody,
	PushTokenType,
	RefreshSessionBody,
	RegisterBody,
	SavePushTokenBody,
	StoreFilters,
	TransactionFilters,
	UpdateCurrentUserBody,
	UpdateOrderBody,
	UpdateProductBody,
	UpdateProductCategoriesBody,
	UpdateStoreBody,
	UpdateTransactionBody,
	UserFilters,
	VerifyBankAccountBody,
	VerifyCodeBody
} from './types';

// Naming: `User` = the signed-in shopper (/users/current), `CurrentStore` =
// the merchant's active store (/stores/current), `Admin` = /admin. Unprefixed
// functions are public resources fetched by id.

// ─── Auth ───────────────────────────────────────────────────────────────────

export const register = async (body: RegisterBody) => {
	const { data } = await api.post<ResponseOf<'/auth/register', 'post'>>(
		'/auth/register',
		body
	);
	return data;
};

// Sends a verification code to the email; finish with verifyCode.
export const login = async (body: LoginBody) => {
	const { data } = await api.post<ResponseOf<'/auth/login', 'post'>>(
		'/auth/login',
		body
	);
	return data;
};

export const verifyCode = async (body: VerifyCodeBody) => {
	const { data } = await api.post<ResponseOf<'/auth/verify-code', 'post'>>(
		'/auth/verify-code',
		body
	);
	return data;
};

export const appleSignIn = async (body: AppleSignInBody) => {
	const { data } = await api.post<ResponseOf<'/auth/apple', 'post'>>(
		'/auth/apple',
		body
	);
	return data;
};

export const startAnonymousSession = async () => {
	const { data } =
		await api.post<ResponseOf<'/auth/anonymous', 'post'>>('/auth/anonymous');
	return data;
};

export const refreshSession = async (body: RefreshSessionBody = {}) => {
	const { data } = await api.post<ResponseOf<'/auth/refresh', 'post'>>(
		'/auth/refresh',
		body
	);
	return data;
};

export const switchStore = async (storeId: string) => {
	const { data } = await api.post<ResponseOf<'/auth/switch-store', 'post'>>(
		'/auth/switch-store',
		{ storeId }
	);
	return data;
};

export const logout = async (body: LogoutBody = {}) => {
	const { data } = await api.post<ResponseOf<'/auth/logout', 'post'>>(
		'/auth/logout',
		body
	);
	return data;
};

// ─── Public ─────────────────────────────────────────────────────────────────

export const getStore = async (storeId: string) => {
	const { data } = await api.get<ResponseOf<'/stores/{id}', 'get'>>(
		`/stores/${storeId}`
	);
	return data;
};

export const getStoreProducts = async (
	storeId: string,
	filters?: ProductFilters
) => {
	const { data } = await api.get<ResponseOf<'/stores/{id}/products', 'get'>>(
		`/stores/${storeId}/products`,
		{ params: filters }
	);
	return data;
};

export const followStore = async (storeId: string) => {
	const { data } = await api.post<ResponseOf<'/stores/{id}/follow', 'post'>>(
		`/stores/${storeId}/follow`
	);
	return data;
};

export const unfollowStore = async (storeId: string) => {
	const { data } = await api.post<ResponseOf<'/stores/{id}/unfollow', 'post'>>(
		`/stores/${storeId}/unfollow`
	);
	return data;
};

export const createStore = async (body: CreateStoreBody) => {
	const { data } = await api.post<ResponseOf<'/stores', 'post'>>(
		'/stores',
		body
	);
	return data;
};

export const deleteStore = async (storeId: string) => {
	await api.delete(`/stores/${storeId}`);
};

export const getProduct = async (productId: string) => {
	const { data } = await api.get<ResponseOf<'/products/{id}', 'get'>>(
		`/products/${productId}`
	);
	return data;
};

export const getRelatedProducts = async (productId: string) => {
	const { data } = await api.get<ResponseOf<'/products/{id}/related', 'get'>>(
		`/products/${productId}/related`
	);
	return data;
};

export const getProductReviews = async (productId: string) => {
	const { data } = await api.get<ResponseOf<'/products/{id}/reviews', 'get'>>(
		`/products/${productId}/reviews`
	);
	return data;
};

export const createProductReview = async (
	productId: string,
	body: { rating: number; body: string }
) => {
	const { data } = await api.post<ResponseOf<'/products/{id}/reviews', 'post'>>(
		`/products/${productId}/reviews`,
		body
	);
	return data;
};

export const getCart = async (cartId: string) => {
	const { data } = await api.get<ResponseOf<'/carts/{id}', 'get'>>(
		`/carts/${cartId}`
	);
	return data;
};

export const addToCart = async (body: AddToCartBody) => {
	const { data } = await api.post<ResponseOf<'/carts/products', 'post'>>(
		'/carts/products',
		body
	);
	return data;
};

export const updateCartProductQuantity = async (
	cartId: string,
	productId: string,
	quantity: number
) => {
	const { data } = await api.put<
		ResponseOf<'/carts/{id}/products/{productId}', 'put'>
	>(`/carts/${cartId}/products/${productId}`, { quantity });
	return data;
};

export const removeFromCart = async (cartId: string, productId: string) => {
	const { data } = await api.delete<
		ResponseOf<'/carts/{id}/products/{productId}', 'delete'>
	>(`/carts/${cartId}/products/${productId}`);
	return data;
};

export const globalSearch = async (query: string) => {
	const { data } = await api.get<ResponseOf<'/search', 'get'>>('/search', {
		params: { query }
	});
	return data;
};

export const getLandingHighlights = async () => {
	const { data } = await api.get<ResponseOf<'/landing/highlights', 'get'>>(
		'/landing/highlights'
	);
	return data;
};

// Build the FormData per platform: React Native appends
// { uri, name, type }, the web appends a File or Blob. Field name: "images".
export const uploadImages = async (formData: FormData) => {
	const { data } = await api.post<ResponseOf<'/uploads/images', 'post'>>(
		'/uploads/images',
		formData,
		{ headers: { 'Content-Type': 'multipart/form-data' } }
	);
	return data;
};

// ─── Current user ───────────────────────────────────────────────────────────

export const getCurrentUser = async () => {
	const { data } =
		await api.get<ResponseOf<'/users/current', 'get'>>('/users/current');
	return data;
};

export const updateCurrentUser = async (body: UpdateCurrentUserBody) => {
	const { data } = await api.put<ResponseOf<'/users/current', 'put'>>(
		'/users/current',
		body
	);
	return data;
};

export const deleteCurrentUser = async () => {
	await api.delete('/users/current');
};

export const getUserFollowedStores = async () => {
	const { data } = await api.get<
		ResponseOf<'/users/current/followed-stores', 'get'>
	>('/users/current/followed-stores');
	return data;
};

export const getUserManagedStores = async () => {
	const { data } = await api.get<
		ResponseOf<'/users/current/managed-stores', 'get'>
	>('/users/current/managed-stores');
	return data;
};

export const getUserOrders = async () => {
	const { data } = await api.get<ResponseOf<'/users/current/orders', 'get'>>(
		'/users/current/orders'
	);
	return data;
};

export const getUserOrder = async (orderId: string) => {
	const { data } = await api.get<
		ResponseOf<'/users/current/orders/{id}', 'get'>
	>(`/users/current/orders/${orderId}`);
	return data;
};

export const createUserOrder = async (body: CreateOrderBody) => {
	const { data } = await api.post<ResponseOf<'/users/current/orders', 'post'>>(
		'/users/current/orders',
		body
	);
	return data;
};

export const confirmUserOrderPickup = async (orderId: string) => {
	const { data } = await api.post<
		ResponseOf<'/users/current/orders/{id}/confirm-pickup', 'post'>
	>(`/users/current/orders/${orderId}/confirm-pickup`);
	return data;
};

export const getUserCarts = async () => {
	const { data } = await api.get<ResponseOf<'/users/current/carts', 'get'>>(
		'/users/current/carts'
	);
	return data;
};

export const getUserCards = async () => {
	const { data } = await api.get<ResponseOf<'/users/current/cards', 'get'>>(
		'/users/current/cards'
	);
	return data;
};

export const deleteUserCard = async (cardId: string) => {
	await api.delete(`/users/current/cards/${cardId}`);
};

// Starts a Paystack card authorization to pay for an existing order.
export const authorizeUserCard = async (orderId: string) => {
	const { data } = await api.post<
		ResponseOf<'/users/current/cards/authorize', 'post'>
	>('/users/current/cards/authorize', { orderId });
	return data;
};

export const getUserDeliveryAddresses = async () => {
	const { data } = await api.get<
		ResponseOf<'/users/current/delivery-addresses', 'get'>
	>('/users/current/delivery-addresses');
	return data;
};

export const addUserDeliveryAddress = async (body: AddressBody) => {
	const { data } = await api.post<
		ResponseOf<'/users/current/delivery-addresses', 'post'>
	>('/users/current/delivery-addresses', body);
	return data;
};

export const updateUserDeliveryAddress = async (
	addressId: string,
	body: AddressBody
) => {
	const { data } = await api.put<
		ResponseOf<'/users/current/delivery-addresses/{id}', 'put'>
	>(`/users/current/delivery-addresses/${addressId}`, body);
	return data;
};

export const deleteUserDeliveryAddress = async (addressId: string) => {
	await api.delete(`/users/current/delivery-addresses/${addressId}`);
};

export const getUserWatchlist = async () => {
	const { data } = await api.get<ResponseOf<'/users/current/watchlist', 'get'>>(
		'/users/current/watchlist'
	);
	return data;
};

export const addToUserWatchlist = async (productId: string) => {
	const { data } = await api.post<
		ResponseOf<'/users/current/watchlist', 'post'>
	>('/users/current/watchlist', { productId });
	return data;
};

export const getUserPushTokens = async () => {
	const { data } = await api.get<
		ResponseOf<'/users/current/push-tokens', 'get'>
	>('/users/current/push-tokens');
	return data;
};

export const saveUserPushToken = async (body: SavePushTokenBody) => {
	const { data } = await api.post<
		ResponseOf<'/users/current/push-tokens', 'post'>
	>('/users/current/push-tokens', body);
	return data;
};

export const deleteUserPushToken = async (
	token: string,
	type: PushTokenType
) => {
	const { data } = await api.delete<
		ResponseOf<'/users/current/push-tokens/{token}', 'delete'>
	>(`/users/current/push-tokens/${encodeURIComponent(token)}`, {
		data: { type }
	});
	return data;
};

// ─── Current store ──────────────────────────────────────────────────────────

export const getCurrentStore = async () => {
	const { data } =
		await api.get<ResponseOf<'/stores/current', 'get'>>('/stores/current');
	return data;
};

export const updateCurrentStore = async (body: UpdateStoreBody) => {
	const { data } = await api.put<ResponseOf<'/stores/current', 'put'>>(
		'/stores/current',
		body
	);
	return data;
};

export const getCurrentStoreBalance = async () => {
	const { data } = await api.get<ResponseOf<'/stores/current/balance', 'get'>>(
		'/stores/current/balance'
	);
	return data;
};

export const getCurrentStoreOverview = async () => {
	const { data } = await api.get<ResponseOf<'/stores/current/overview', 'get'>>(
		'/stores/current/overview'
	);
	return data;
};

export const getCurrentStoreManagers = async () => {
	const { data } = await api.get<ResponseOf<'/stores/current/managers', 'get'>>(
		'/stores/current/managers'
	);
	return data;
};

export const getCurrentStoreCustomer = async (userId: string) => {
	const { data } = await api.get<
		ResponseOf<'/stores/current/customers/{id}', 'get'>
	>(`/stores/current/customers/${userId}`);
	return data;
};

export const getCurrentStoreProducts = async (filters?: ProductFilters) => {
	const { data } = await api.get<ResponseOf<'/stores/current/products', 'get'>>(
		'/stores/current/products',
		{ params: filters }
	);
	return data;
};

export const getCurrentStoreProduct = async (productId: string) => {
	const { data } = await api.get<
		ResponseOf<'/stores/current/products/{id}', 'get'>
	>(`/stores/current/products/${productId}`);
	return data;
};

export const createCurrentStoreProduct = async (body: CreateProductBody) => {
	const { data } = await api.post<
		ResponseOf<'/stores/current/products', 'post'>
	>('/stores/current/products', body);
	return data;
};

export const updateCurrentStoreProduct = async (
	productId: string,
	body: UpdateProductBody
) => {
	const { data } = await api.put<
		ResponseOf<'/stores/current/products/{id}', 'put'>
	>(`/stores/current/products/${productId}`, body);
	return data;
};

export const deleteCurrentStoreProduct = async (productId: string) => {
	await api.delete(`/stores/current/products/${productId}`);
};

export const updateCurrentStoreProductCategories = async (
	productId: string,
	body: UpdateProductCategoriesBody
) => {
	const { data } = await api.put<
		ResponseOf<'/stores/current/products/{id}/categories', 'put'>
	>(`/stores/current/products/${productId}/categories`, body);
	return data;
};

export const getCurrentStoreProductReviews = async (productId: string) => {
	const { data } = await api.get<
		ResponseOf<'/stores/current/products/{id}/reviews', 'get'>
	>(`/stores/current/products/${productId}/reviews`);
	return data;
};

export const getCurrentStoreOrders = async (filters?: OrderFilters) => {
	const { data } = await api.get<ResponseOf<'/stores/current/orders', 'get'>>(
		'/stores/current/orders',
		{ params: filters }
	);
	return data;
};

export const getCurrentStoreOrder = async (orderId: string) => {
	const { data } = await api.get<
		ResponseOf<'/stores/current/orders/{id}', 'get'>
	>(`/stores/current/orders/${orderId}`);
	return data;
};

export const updateCurrentStoreOrder = async (
	orderId: string,
	body: UpdateOrderBody
) => {
	const { data } = await api.put<
		ResponseOf<'/stores/current/orders/{id}', 'put'>
	>(`/stores/current/orders/${orderId}`, body);
	return data;
};

export const getCurrentStoreCategories = async () => {
	const { data } = await api.get<
		ResponseOf<'/stores/current/categories', 'get'>
	>('/stores/current/categories');
	return data;
};

export const createCurrentStoreCategory = async (body: CategoryBody) => {
	const { data } = await api.post<
		ResponseOf<'/stores/current/categories', 'post'>
	>('/stores/current/categories', body);
	return data;
};

export const updateCurrentStoreCategory = async (
	categoryId: string,
	body: CategoryBody
) => {
	const { data } = await api.put<
		ResponseOf<'/stores/current/categories/{id}', 'put'>
	>(`/stores/current/categories/${categoryId}`, body);
	return data;
};

export const deleteCurrentStoreCategory = async (categoryId: string) => {
	await api.delete(`/stores/current/categories/${categoryId}`);
};

export const getCurrentStoreAddresses = async () => {
	const { data } = await api.get<
		ResponseOf<'/stores/current/addresses', 'get'>
	>('/stores/current/addresses');
	return data;
};

export const createCurrentStoreAddress = async (body: AddressBody) => {
	const { data } = await api.post<
		ResponseOf<'/stores/current/addresses', 'post'>
	>('/stores/current/addresses', body);
	return data;
};

export const updateCurrentStoreAddress = async (
	addressId: string,
	body: AddressBody
) => {
	const { data } = await api.put<
		ResponseOf<'/stores/current/addresses/{id}', 'put'>
	>(`/stores/current/addresses/${addressId}`, body);
	return data;
};

export const deleteCurrentStoreAddress = async (addressId: string) => {
	await api.delete(`/stores/current/addresses/${addressId}`);
};

export const getCurrentStoreTransactions = async (
	filters?: TransactionFilters
) => {
	const { data } = await api.get<
		ResponseOf<'/stores/current/transactions', 'get'>
	>('/stores/current/transactions', { params: filters });
	return data;
};

export const getCurrentStoreTransaction = async (transactionId: string) => {
	const { data } = await api.get<
		ResponseOf<'/stores/current/transactions/{id}', 'get'>
	>(`/stores/current/transactions/${transactionId}`);
	return data;
};

export const createCurrentStorePayout = async (body: CreatePayoutBody) => {
	const { data } = await api.post<
		ResponseOf<'/stores/current/payouts', 'post'>
	>('/stores/current/payouts', body);
	return data;
};

export const getCurrentStorePayoutAccounts = async () => {
	const { data } = await api.get<
		ResponseOf<'/stores/current/payout-accounts', 'get'>
	>('/stores/current/payout-accounts');
	return data;
};

export const createCurrentStorePayoutAccount = async (
	body: CreatePayoutAccountBody
) => {
	const { data } = await api.post<
		ResponseOf<'/stores/current/payout-accounts', 'post'>
	>('/stores/current/payout-accounts', body);
	return data;
};

export const setDefaultCurrentStorePayoutAccount = async (
	payoutAccountId: string
) => {
	const { data } = await api.post<
		ResponseOf<'/stores/current/payout-accounts/{id}/default', 'post'>
	>(`/stores/current/payout-accounts/${payoutAccountId}/default`);
	return data;
};

export const deleteCurrentStorePayoutAccount = async (
	payoutAccountId: string
) => {
	const { data } = await api.delete<
		ResponseOf<'/stores/current/payout-accounts/{id}', 'delete'>
	>(`/stores/current/payout-accounts/${payoutAccountId}`);
	return data;
};

export const verifyCurrentStoreBankAccount = async (
	body: VerifyBankAccountBody
) => {
	const { data } = await api.post<
		ResponseOf<'/stores/current/verify-bank-account', 'post'>
	>('/stores/current/verify-bank-account', body);
	return data;
};

// ─── Admin ──────────────────────────────────────────────────────────────────

export const loginAdmin = async (body: AdminLoginBody) => {
	const { data } = await api.post<ResponseOf<'/admin/login', 'post'>>(
		'/admin/login',
		body
	);
	return data;
};

// Rotates the httpOnly adminRefreshToken cookie.
export const refreshAdminSession = async () => {
	const { data } =
		await api.post<ResponseOf<'/admin/refresh', 'post'>>('/admin/refresh');
	return data;
};

export const logoutAdmin = async () => {
	const { data } =
		await api.post<ResponseOf<'/admin/logout', 'post'>>('/admin/logout');
	return data;
};

export const getAdminOverview = async () => {
	const { data } =
		await api.get<ResponseOf<'/admin/overview', 'get'>>('/admin/overview');
	return data;
};

export const getAdminOrders = async (filters?: OrderFilters) => {
	const { data } = await api.get<ResponseOf<'/admin/orders', 'get'>>(
		'/admin/orders',
		{
			params: filters
		}
	);
	return data;
};

export const getAdminOrder = async (orderId: string) => {
	const { data } = await api.get<ResponseOf<'/admin/orders/{id}', 'get'>>(
		`/admin/orders/${orderId}`
	);
	return data;
};

export const updateAdminOrder = async (
	orderId: string,
	body: UpdateOrderBody
) => {
	const { data } = await api.put<ResponseOf<'/admin/orders/{id}', 'put'>>(
		`/admin/orders/${orderId}`,
		body
	);
	return data;
};

export const getAdminProducts = async (filters?: ProductFilters) => {
	const { data } = await api.get<ResponseOf<'/admin/products', 'get'>>(
		'/admin/products',
		{
			params: filters
		}
	);
	return data;
};

export const getAdminProduct = async (productId: string) => {
	const { data } = await api.get<ResponseOf<'/admin/products/{id}', 'get'>>(
		`/admin/products/${productId}`
	);
	return data;
};

export const createAdminProduct = async (body: AdminCreateProductBody) => {
	const { data } = await api.post<ResponseOf<'/admin/products', 'post'>>(
		'/admin/products',
		body
	);
	return data;
};

export const updateAdminProduct = async (
	productId: string,
	body: UpdateProductBody
) => {
	const { data } = await api.put<ResponseOf<'/admin/products/{id}', 'put'>>(
		`/admin/products/${productId}`,
		body
	);
	return data;
};

export const deleteAdminProduct = async (productId: string) => {
	await api.delete(`/admin/products/${productId}`);
};

export const getAdminProductReviews = async (productId: string) => {
	const { data } = await api.get<
		ResponseOf<'/admin/products/{id}/reviews', 'get'>
	>(`/admin/products/${productId}/reviews`);
	return data;
};

export const getAdminUsers = async (filters?: UserFilters) => {
	const { data } = await api.get<ResponseOf<'/admin/users', 'get'>>(
		'/admin/users',
		{
			params: filters
		}
	);
	return data;
};

export const getAdminUser = async (userId: string) => {
	const { data } = await api.get<ResponseOf<'/admin/users/{id}', 'get'>>(
		`/admin/users/${userId}`
	);
	return data;
};

export const updateAdminUser = async (
	userId: string,
	body: AdminUpdateUserBody
) => {
	const { data } = await api.put<ResponseOf<'/admin/users/{id}', 'put'>>(
		`/admin/users/${userId}`,
		body
	);
	return data;
};

export const getAdminUserSessions = async (userId: string) => {
	const { data } = await api.get<
		ResponseOf<'/admin/users/{id}/sessions', 'get'>
	>(`/admin/users/${userId}/sessions`);
	return data;
};

export const getAdminUserStores = async (userId: string) => {
	const { data } = await api.get<ResponseOf<'/admin/users/{id}/stores', 'get'>>(
		`/admin/users/${userId}/stores`
	);
	return data;
};

export const getAdminStores = async (filters?: StoreFilters) => {
	const { data } = await api.get<ResponseOf<'/admin/stores', 'get'>>(
		'/admin/stores',
		{
			params: filters
		}
	);
	return data;
};

export const getAdminStore = async (storeId: string) => {
	const { data } = await api.get<ResponseOf<'/admin/stores/{id}', 'get'>>(
		`/admin/stores/${storeId}`
	);
	return data;
};

export const createAdminStore = async (body: AdminCreateStoreBody) => {
	const { data } = await api.post<ResponseOf<'/admin/stores', 'post'>>(
		'/admin/stores',
		body
	);
	return data;
};

export const updateAdminStore = async (
	storeId: string,
	body: UpdateStoreBody
) => {
	const { data } = await api.put<ResponseOf<'/admin/stores/{id}', 'put'>>(
		`/admin/stores/${storeId}`,
		body
	);
	return data;
};

export const deleteAdminStore = async (storeId: string) => {
	await api.delete(`/admin/stores/${storeId}`);
};

export const getAdminStoreProducts = async (
	storeId: string,
	filters?: ProductFilters
) => {
	const { data } = await api.get<
		ResponseOf<'/admin/stores/{id}/products', 'get'>
	>(`/admin/stores/${storeId}/products`, { params: filters });
	return data;
};

export const getAdminStoreOrders = async (
	storeId: string,
	filters?: OrderFilters
) => {
	const { data } = await api.get<
		ResponseOf<'/admin/stores/{id}/orders', 'get'>
	>(`/admin/stores/${storeId}/orders`, { params: filters });
	return data;
};

export const getAdminStoreTransactions = async (
	storeId: string,
	filters?: TransactionFilters
) => {
	const { data } = await api.get<
		ResponseOf<'/admin/stores/{id}/transactions', 'get'>
	>(`/admin/stores/${storeId}/transactions`, { params: filters });
	return data;
};

export const getAdminStoreManagers = async (storeId: string) => {
	const { data } = await api.get<
		ResponseOf<'/admin/stores/{id}/managers', 'get'>
	>(`/admin/stores/${storeId}/managers`);
	return data;
};

export const getAdminStorePayoutAccounts = async (storeId: string) => {
	const { data } = await api.get<
		ResponseOf<'/admin/stores/{id}/payout-accounts', 'get'>
	>(`/admin/stores/${storeId}/payout-accounts`);
	return data;
};

export const createAdminStorePayoutAccount = async (
	storeId: string,
	body: CreatePayoutAccountBody
) => {
	const { data } = await api.post<
		ResponseOf<'/admin/stores/{id}/payout-accounts', 'post'>
	>(`/admin/stores/${storeId}/payout-accounts`, body);
	return data;
};

export const setDefaultAdminStorePayoutAccount = async (
	storeId: string,
	payoutAccountId: string
) => {
	const { data } = await api.post<
		ResponseOf<'/admin/stores/{id}/payout-accounts/{accountId}/default', 'post'>
	>(`/admin/stores/${storeId}/payout-accounts/${payoutAccountId}/default`);
	return data;
};

export const deleteAdminStorePayoutAccount = async (
	storeId: string,
	payoutAccountId: string
) => {
	const { data } = await api.delete<
		ResponseOf<'/admin/stores/{id}/payout-accounts/{accountId}', 'delete'>
	>(`/admin/stores/${storeId}/payout-accounts/${payoutAccountId}`);
	return data;
};

export const verifyAdminBankAccount = async (body: VerifyBankAccountBody) => {
	const { data } = await api.post<
		ResponseOf<'/admin/verify-bank-account', 'post'>
	>('/admin/verify-bank-account', body);
	return data;
};

export const updateAdminTransaction = async (
	transactionId: string,
	body: UpdateTransactionBody
) => {
	const { data } = await api.patch<
		ResponseOf<'/admin/transactions/{id}', 'patch'>
	>(`/admin/transactions/${transactionId}`, body);
	return data;
};

export const bulkUpdateAdminUsers = async (
	ids: string[],
	update: { field: 'suspended'; value: boolean }
) => {
	const { data } = await api.post<ResponseOf<'/admin/users/bulk', 'post'>>(
		'/admin/users/bulk',
		{
			ids,
			...update
		}
	);
	return data;
};

export const bulkDeleteAdminUsers = async (ids: string[]) => {
	const { data } = await api.delete<ResponseOf<'/admin/users/bulk', 'delete'>>(
		'/admin/users/bulk',
		{
			data: { ids }
		}
	);
	return data;
};

export const bulkUpdateAdminOrders = async (
	ids: string[],
	update: {
		field: 'status';
		value: BulkOrderUpdateBody['value'];
	}
) => {
	const { data } = await api.post<ResponseOf<'/admin/orders/bulk', 'post'>>(
		'/admin/orders/bulk',
		{
			ids,
			...update
		}
	);
	return data;
};

export const bulkDeleteAdminOrders = async (ids: string[]) => {
	const { data } = await api.delete<ResponseOf<'/admin/orders/bulk', 'delete'>>(
		'/admin/orders/bulk',
		{
			data: { ids }
		}
	);
	return data;
};

export const bulkUpdateAdminProducts = async (
	ids: string[],
	update: {
		field: 'status';
		value: BulkProductUpdateBody['value'];
	}
) => {
	const { data } = await api.post<ResponseOf<'/admin/products/bulk', 'post'>>(
		'/admin/products/bulk',
		{
			ids,
			...update
		}
	);
	return data;
};

export const bulkDeleteAdminProducts = async (ids: string[]) => {
	const { data } = await api.delete<
		ResponseOf<'/admin/products/bulk', 'delete'>
	>('/admin/products/bulk', { data: { ids } });
	return data;
};

export const bulkUpdateAdminStores = async (
	ids: string[],
	update: { field: 'unlisted'; value: boolean }
) => {
	const { data } = await api.post<ResponseOf<'/admin/stores/bulk', 'post'>>(
		'/admin/stores/bulk',
		{
			ids,
			...update
		}
	);
	return data;
};

export const bulkDeleteAdminStores = async (ids: string[]) => {
	const { data } = await api.delete<ResponseOf<'/admin/stores/bulk', 'delete'>>(
		'/admin/stores/bulk',
		{
			data: { ids }
		}
	);
	return data;
};
