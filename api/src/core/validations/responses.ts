import { z } from '@hono/zod-openapi';

import {
	OrderStatus,
	ProductStatus,
	PushTokenType,
	TransactionStatus,
	TransactionType
} from '../../generated/prisma/client';

const timestamp = z
	.date()
	.transform(date => date.toISOString())
	.openapi({ type: 'string', format: 'date-time' });

// Money columns are BigInt in Postgres; amounts fit comfortably in a double.
const amount = z
	.union([z.bigint(), z.number().int()])
	.transform(value => Number(value))
	.openapi({ type: 'integer' });

// `.nullable()` on a named schema makes the shared component nullable in the
// generated document, so nullable references use this instead.
const orNull = <Schema extends z.ZodType>(schema: Schema) =>
	z.union([schema, z.null()]);

// ─── Models ─────────────────────────────────────────────────────────────────

export const Image = z
	.object({ id: z.string(), path: z.string() })
	.openapi('Image');

export const AdminImage = Image.extend({ publicId: z.string() }).openapi(
	'AdminImage'
);

export const PublicUser = z
	.object({ id: z.string(), name: z.string() })
	.openapi('PublicUser');

export const CurrentUser = PublicUser.extend({
	email: z.string().nullable(),
	isAnonymous: z.boolean(),
	createdAt: timestamp,
	updatedAt: timestamp
}).openapi('CurrentUser');

export const User = CurrentUser.extend({ suspended: z.boolean() }).openapi(
	'User'
);

const storeColumns = {
	id: z.string(),
	name: z.string(),
	description: z.string().nullable(),
	website: z.string().nullable(),
	twitter: z.string().nullable(),
	instagram: z.string().nullable(),
	whatsapp: z.string().nullable(),
	unlisted: z.boolean(),
	createdAt: timestamp,
	updatedAt: timestamp
};

export const Store = z
	.object({ ...storeColumns, image: orNull(Image) })
	.openapi('Store');

export const AdminStore = z
	.object({
		...storeColumns,
		unrealizedRevenue: amount,
		realizedRevenue: amount,
		paidOut: amount,
		pendingPayouts: amount,
		orderCount: z.number().int(),
		image: orNull(AdminImage)
	})
	.openapi('AdminStore');

const productColumns = {
	id: z.string(),
	name: z.string(),
	description: z.string(),
	unitPrice: z.number().int(),
	quantity: z.number().int(),
	storeId: z.string(),
	status: z.enum(ProductStatus),
	createdAt: timestamp,
	updatedAt: timestamp
};

export const Product = z
	.object({ ...productColumns, images: z.array(Image) })
	.openapi('Product');

export const AdminProduct = z
	.object({ ...productColumns, images: z.array(AdminImage) })
	.openapi('AdminProduct');

export const StoreProductCategory = z
	.object({
		id: z.string(),
		storeId: z.string(),
		name: z.string(),
		description: z.string().nullable(),
		createdAt: timestamp,
		updatedAt: timestamp
	})
	.openapi('StoreProductCategory');

export const ProductCategory = z
	.object({
		productId: z.string(),
		categoryId: z.string(),
		createdAt: timestamp,
		updatedAt: timestamp,
		category: StoreProductCategory
	})
	.openapi('ProductCategory');

export const ProductReview = z
	.object({
		id: z.string(),
		userId: z.string(),
		productId: z.string(),
		body: z.string().nullable(),
		rating: z.number().int(),
		createdAt: timestamp,
		updatedAt: timestamp,
		user: PublicUser
	})
	.openapi('ProductReview');

export const Address = z
	.object({
		id: z.string(),
		name: z.string(),
		line1: z.string(),
		line2: z.string().nullable(),
		city: z.string(),
		state: z.string(),
		country: z.string(),
		postcode: z.string().nullable(),
		latitude: z.number().nullable(),
		longitude: z.number().nullable(),
		userId: z.string().nullable(),
		storeId: z.string().nullable(),
		createdAt: timestamp,
		updatedAt: timestamp
	})
	.openapi('Address');

export const Order = z
	.object({
		id: z.string(),
		serialNumber: z.number().int(),
		userId: z.string(),
		storeId: z.string(),
		status: z.enum(OrderStatus),
		transactionFee: z.number().int(),
		serviceFee: z.number().int(),
		total: z.number().int(),
		createdAt: timestamp,
		updatedAt: timestamp
	})
	.openapi('Order');

const orderProductColumns = {
	orderId: z.string(),
	productId: z.string(),
	unitPrice: z.number().int(),
	quantity: z.number().int()
};

export const Cart = z
	.object({
		id: z.string(),
		userId: z.string().nullable(),
		storeId: z.string(),
		createdAt: timestamp,
		updatedAt: timestamp
	})
	.openapi('Cart');

export const CartProduct = z
	.object({
		cartId: z.string(),
		productId: z.string(),
		quantity: z.number().int()
	})
	.openapi('CartProduct');

export const Card = z
	.object({
		id: z.string(),
		userId: z.string(),
		email: z.string(),
		cardType: z.string(),
		last4: z.string(),
		expMonth: z.string(),
		expYear: z.string(),
		bank: z.string(),
		countryCode: z.string(),
		createdAt: timestamp,
		updatedAt: timestamp
	})
	.openapi('Card');

export const StoreManager = z
	.object({
		storeId: z.string(),
		managerId: z.string(),
		createdAt: timestamp,
		updatedAt: timestamp
	})
	.openapi('StoreManager');

export const StoreFollower = z
	.object({
		storeId: z.string(),
		followerId: z.string(),
		createdAt: timestamp,
		updatedAt: timestamp
	})
	.openapi('StoreFollower');

export const WatchlistProduct = z
	.object({ userId: z.string(), productId: z.string() })
	.openapi('WatchlistProduct');

export const UserPushToken = z
	.object({
		userId: z.string(),
		token: z.string(),
		type: z.enum(PushTokenType),
		createdAt: timestamp,
		updatedAt: timestamp
	})
	.openapi('UserPushToken');

export const Transaction = z
	.object({
		id: z.string(),
		storeId: z.string(),
		type: z.enum(TransactionType),
		status: z.enum(TransactionStatus),
		amount,
		description: z.string().nullable(),
		orderId: z.string().nullable(),
		payoutId: z.string().nullable(),
		balanceAfter: amount,
		createdAt: timestamp,
		updatedAt: timestamp
	})
	.openapi('Transaction');

export const PayoutAccount = z
	.object({
		id: z.string(),
		accountNumber: z.string(),
		accountName: z.string().nullable(),
		bankCode: z.string(),
		bankName: z.string().nullable(),
		label: z.string().nullable(),
		isDefault: z.boolean(),
		createdAt: timestamp
	})
	.openapi('PayoutAccount');

const sessionColumns = {
	id: z.string(),
	userAgent: z.string().nullable(),
	ipAddress: z.string().nullable(),
	lastActiveAt: timestamp,
	revoked: z.boolean(),
	createdAt: timestamp
};

export const Session = z
	.object({ ...sessionColumns, userId: z.string() })
	.openapi('Session');

export const AdminSession = z
	.object({ ...sessionColumns, adminId: z.string() })
	.openapi('AdminSession');

export const StoreBalance = z
	.object({
		realizedRevenue: z.number().int(),
		unrealizedRevenue: z.number().int(),
		paidOut: z.number().int(),
		pendingPayouts: z.number().int(),
		available: z.number().int()
	})
	.openapi('StoreBalance');

export const Credit = z.object({ balance: z.number().int() }).openapi('Credit');

export const UploadedImage = z
	.object({ url: z.string(), publicId: z.string() })
	.openapi('UploadedImage');

// ─── With relations ─────────────────────────────────────────────────────────

export const CategorizedProduct = Product.extend({
	categories: z.array(ProductCategory)
}).openapi('CategorizedProduct');

export const ProductDetail = CategorizedProduct.extend({
	store: Store,
	reviews: z.array(ProductReview)
}).openapi('ProductDetail');

export const AdminProductDetail = AdminProduct.extend({
	categories: z.array(ProductCategory),
	store: AdminStore,
	reviews: z.array(ProductReview)
}).openapi('AdminProductDetail');

export const AdminListedProduct = AdminProduct.extend({
	categories: z.array(ProductCategory),
	store: AdminStore
}).openapi('AdminListedProduct');

export const FeaturedProduct = Product.extend({ store: Store }).openapi(
	'FeaturedProduct'
);

export const StoreDetail = Store.extend({
	products: z.array(Product),
	categories: z.array(StoreProductCategory),
	followerCount: z.number().int()
}).openapi('StoreDetail');

export const AdminStoreDetail = AdminStore.extend({
	products: z.array(AdminProduct),
	categories: z.array(StoreProductCategory),
	followerCount: z.number().int()
}).openapi('AdminStoreDetail');

export const StoreWithAddresses = Store.extend({
	addresses: z.array(Address)
}).openapi('StoreWithAddresses');

export const CartItem = CartProduct.extend({ product: Product }).openapi(
	'CartItem'
);

export const UserCart = Cart.extend({
	products: z.array(CartItem),
	store: Store
}).openapi('UserCart');

export const CartDetail = Cart.extend({
	products: z.array(CartItem),
	store: StoreWithAddresses,
	total: z.number().int(),
	fees: z.object({
		transaction: z.number().int(),
		service: z.number().int(),
		total: z.number().int()
	})
}).openapi('CartDetail');

export const OrderItem = z
	.object({ ...orderProductColumns, product: Product })
	.openapi('OrderItem');

export const UserOrder = Order.extend({
	store: StoreWithAddresses,
	products: z.array(OrderItem)
}).openapi('UserOrder');

export const OrderDetail = UserOrder.extend({ user: PublicUser }).openapi(
	'OrderDetail'
);

export const AdminOrderDetail = Order.extend({
	store: AdminStore.extend({ addresses: z.array(Address) }),
	products: z.array(
		z.object({ ...orderProductColumns, product: AdminProduct })
	),
	user: User
}).openapi('AdminOrderDetail');

export const StoreOrder = Order.extend({ user: PublicUser }).openapi(
	'StoreOrder'
);

export const AdminStoreOrder = Order.extend({ user: User }).openapi(
	'AdminStoreOrder'
);

export const AdminOrder = Order.extend({
	store: AdminStore,
	user: User
}).openapi('AdminOrder');

export const StoreManagerWithUser = StoreManager.extend({
	manager: PublicUser
}).openapi('StoreManagerWithUser');

export const AdminStoreManager = StoreManager.extend({ manager: User }).openapi(
	'AdminStoreManager'
);

export const ManagedStore = StoreManager.extend({ store: AdminStore }).openapi(
	'ManagedStore'
);

export const StoreTransaction = Transaction.extend({
	order: orNull(Order)
}).openapi('StoreTransaction');

export const TransactionDetail = StoreTransaction.extend({
	store: Store
}).openapi('TransactionDetail');

export const WatchlistItem = WatchlistProduct.extend({
	product: FeaturedProduct
}).openapi('WatchlistItem');

export const StoreCustomer = z
	.object({
		id: z.string(),
		name: z.string(),
		orders: z.array(Order.extend({ products: z.array(OrderItem) }))
	})
	.openapi('StoreCustomer');

// ─── Responses ──────────────────────────────────────────────────────────────

export const Message = z.object({ message: z.string() }).openapi('Message');

export const SessionTokens = z
	.object({ accessToken: z.string(), refreshToken: z.string() })
	.openapi('SessionTokens');

export const SignInResponse = SessionTokens.extend({
	userId: z.string()
}).openapi('SignInResponse');

export const StoreViewerContext = z
	.object({
		isFollowing: z.boolean(),
		cart: orNull(Cart.extend({ products: z.array(CartProduct) }))
	})
	.openapi('StoreViewerContext');

export const GetStoreResponse = z
	.object({
		store: StoreDetail,
		viewerContext: orNull(StoreViewerContext)
	})
	.openapi('GetStoreResponse');

export const AdminGetStoreResponse = z
	.object({
		store: AdminStoreDetail,
		viewerContext: orNull(StoreViewerContext)
	})
	.openapi('AdminGetStoreResponse');

export const ProductViewerContext = z
	.object({ cartProduct: orNull(CartProduct) })
	.openapi('ProductViewerContext');

export const GetProductResponse = z
	.object({
		product: ProductDetail,
		viewerContext: orNull(ProductViewerContext)
	})
	.openapi('GetProductResponse');

export const AdminGetProductResponse = z
	.object({
		product: AdminProductDetail,
		viewerContext: orNull(ProductViewerContext)
	})
	.openapi('AdminGetProductResponse');

export const GetCartResponse = z
	.object({
		cart: CartDetail,
		viewerContext: orNull(z.object({ cards: z.array(Card) }))
	})
	.openapi('GetCartResponse');

export const CardAuthorization = z
	.object({
		authorization_url: z.string(),
		access_code: z.string(),
		reference: z.string()
	})
	.openapi('CardAuthorization');

export const CreateOrderResponse = z
	.object({
		order: Order,
		cardAuthorizationData: CardAuthorization.optional()
	})
	.openapi('CreateOrderResponse');

export const LandingHighlightsResponse = z
	.object({
		trendingStores: z.array(Store),
		featuredProducts: z.array(FeaturedProduct)
	})
	.openapi('LandingHighlightsResponse');

export const VerifyBankAccountResponse = z
	.object({ accountNumber: z.string(), accountName: z.string() })
	.openapi('VerifyBankAccountResponse');

export const AdminOverview = z
	.object({
		totalStores: z.number().int(),
		totalOrders: z.number().int(),
		totalProducts: z.number().int(),
		totalUsers: z.number().int(),
		totalRevenue: z.number().int()
	})
	.openapi('AdminOverview');

export const BulkActionResponse = z
	.object({ count: z.number().int() })
	.openapi('BulkActionResponse');

// ─── Route helpers ──────────────────────────────────────────────────────────

export const json = <Schema extends z.ZodType>(
	schema: Schema,
	description: string
) => ({
	description,
	content: { 'application/json': { schema } }
});

export const body = <Schema extends z.ZodType>(schema: Schema) => ({
	content: { 'application/json': { schema } },
	required: true
});

export const idParams = z.object({ id: z.string() });

export const noContent = { 204: { description: 'No content' } };

// Parsing drops any field the schema does not list, so a select that grows
// cannot leak columns into a response.
export const serialize = <Schema extends z.ZodType>(
	schema: Schema,
	data: z.input<Schema>
): z.output<Schema> => schema.parse(data);

// The data layer picks admin selects from `c.var.isAdmin` at runtime, so the
// compiler only sees the public shape. Parsing still rejects a missing field.
export const serializeAdmin = <Schema extends z.ZodType>(
	schema: Schema,
	data: unknown
): z.output<Schema> => schema.parse(data);
