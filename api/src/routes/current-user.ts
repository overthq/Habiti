import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';

import type { AppEnv } from '../types/hono';
import { zodHook } from '../utils/validation';
import { authenticate, requireFullAccount } from '../middleware/auth';
import { hydrateQuery } from '../utils/queries';
import * as UserLogic from '../core/logic/users';
import * as ProductLogic from '../core/logic/products';
import * as CartLogic from '../core/logic/carts';
import * as CardLogic from '../core/logic/cards';
import * as OrderLogic from '../core/logic/orders';
import * as AddressLogic from '../core/logic/addresses';
import * as Schemas from '../core/validations/rest';
import * as Shapes from '../core/data/shapes';
import {
	Address,
	body,
	Card,
	CardAuthorization,
	CreateOrderResponse,
	Credit,
	CurrentUser,
	GetCartResponse,
	idParams,
	json,
	Message,
	noContent,
	OrderDetail,
	serialize,
	Session,
	Store,
	UserCart,
	UserOrder,
	UserPushToken,
	WatchlistItem,
	WatchlistProduct
} from '../core/validations/responses';

const currentUser = new OpenAPIHono<AppEnv>({ defaultHook: zodHook });

currentUser.use('*', authenticate);

const UserResponse = z.object({ user: CurrentUser });

currentUser.openapi(
	createRoute({
		method: 'get',
		path: '/',
		responses: { 200: json(UserResponse, 'The signed-in user') }
	}),
	async c => {
		const user = await UserLogic.getCurrentUser(c);
		return c.json(serialize(UserResponse, { user }), 200);
	}
);

currentUser.openapi(
	createRoute({
		method: 'put',
		path: '/',
		request: { body: body(Schemas.updateUserBodySchema) },
		responses: { 200: json(UserResponse, 'The updated user') }
	}),
	async c => {
		const { name, email } = c.req.valid('json');

		const user = await UserLogic.updateCurrentUser(c, { name, email });
		return c.json(serialize(UserResponse, { user }), 200);
	}
);

currentUser.openapi(
	createRoute({ method: 'delete', path: '/', responses: noContent }),
	async c => {
		await UserLogic.deleteCurrentUser(c);
		return c.body(null, 204);
	}
);

const CreditResponse = z.object({ credit: Credit });

currentUser.openapi(
	createRoute({
		method: 'get',
		path: '/credit',
		responses: { 200: json(CreditResponse, 'Store credit from refunds') }
	}),
	async c => {
		const credit = await UserLogic.getCurrentUserCredit(c);
		return c.json(serialize(CreditResponse, { credit }), 200);
	}
);

const StoresResponse = z.object({ stores: z.array(Store) });

currentUser.openapi(
	createRoute({
		method: 'get',
		path: '/followed-stores',
		responses: { 200: json(StoresResponse, 'Stores the user follows') }
	}),
	async c => {
		const stores = await UserLogic.getFollowedStores(c);
		return c.json(serialize(StoresResponse, { stores }), 200);
	}
);

currentUser.openapi(
	createRoute({
		method: 'get',
		path: '/managed-stores',
		responses: { 200: json(StoresResponse, 'Stores the user manages') }
	}),
	async c => {
		const stores = await UserLogic.getManagedStores(c);
		return c.json(serialize(StoresResponse, { stores }), 200);
	}
);

const orderQueryFields = ['status', 'storeId', 'total', 'createdAt'] as const;
const orderQueryOrderBy = ['total', 'createdAt'] as const;
const cartQueryFields = ['storeId', 'createdAt'] as const;
const cartQueryOrderBy = ['createdAt'] as const;

const OrdersResponse = z.object({ orders: z.array(UserOrder) });

currentUser.openapi(
	createRoute({
		method: 'get',
		path: '/orders',
		responses: { 200: json(OrdersResponse, "The user's orders") }
	}),
	async c => {
		const query = hydrateQuery(c.req.query(), {
			allowedFields: orderQueryFields,
			allowedOrderBy: orderQueryOrderBy
		});

		const orders = await UserLogic.getOrders(c, query);
		return c.json(serialize(OrdersResponse, { orders }), 200);
	}
);

const CartsResponse = z.object({ carts: z.array(UserCart) });

currentUser.openapi(
	createRoute({
		method: 'get',
		path: '/carts',
		responses: { 200: json(CartsResponse, "The user's carts") }
	}),
	async c => {
		const query = hydrateQuery(c.req.query(), {
			allowedFields: cartQueryFields,
			allowedOrderBy: cartQueryOrderBy
		});

		const carts = await UserLogic.getCarts(c, query);
		return c.json(serialize(CartsResponse, { carts }), 200);
	}
);

currentUser.openapi(
	createRoute({
		method: 'get',
		path: '/carts/{id}',
		request: { params: idParams },
		responses: { 200: json(GetCartResponse, 'A cart and its fees') }
	}),
	async c => {
		const result = await CartLogic.getCartById(c, c.req.valid('param').id);
		return c.json(serialize(GetCartResponse, result), 200);
	}
);

const CardsResponse = z.object({ cards: z.array(Card) });

currentUser.openapi(
	createRoute({
		method: 'get',
		path: '/cards',
		responses: { 200: json(CardsResponse, "The user's saved cards") }
	}),
	async c => {
		const cards = await UserLogic.getCards(c);
		return c.json(serialize(CardsResponse, { cards }), 200);
	}
);

const AddressesResponse = z.object({ addresses: z.array(Address) });
const AddressResponse = z.object({ address: Address });

currentUser.openapi(
	createRoute({
		method: 'get',
		path: '/delivery-addresses',
		responses: { 200: json(AddressesResponse, "The user's addresses") }
	}),
	async c => {
		const addresses = await UserLogic.getDeliveryAddresses(c);
		return c.json(serialize(AddressesResponse, { addresses }), 200);
	}
);

currentUser.openapi(
	createRoute({
		method: 'post',
		path: '/delivery-addresses',
		request: { body: body(Schemas.createAddressBodySchema) },
		responses: { 201: json(AddressResponse, 'The new address') }
	}),
	async c => {
		const address = await AddressLogic.createUserAddress(
			c,
			c.req.valid('json')
		);
		return c.json(serialize(AddressResponse, { address }), 201);
	}
);

currentUser.openapi(
	createRoute({
		method: 'put',
		path: '/delivery-addresses/{id}',
		request: {
			params: idParams,
			body: body(Schemas.updateAddressBodySchema)
		},
		responses: { 200: json(AddressResponse, 'The updated address') }
	}),
	async c => {
		const address = await AddressLogic.editUserAddress(
			c,
			c.req.valid('param').id,
			c.req.valid('json')
		);
		return c.json(serialize(AddressResponse, { address }), 200);
	}
);

currentUser.openapi(
	createRoute({
		method: 'delete',
		path: '/delivery-addresses/{id}',
		request: { params: idParams },
		responses: noContent
	}),
	async c => {
		await AddressLogic.deleteUserAddress(c, c.req.valid('param').id);
		return c.body(null, 204);
	}
);

const OrderResponse = z.object({ order: OrderDetail });

currentUser.openapi(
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

currentUser.openapi(
	createRoute({
		method: 'post',
		path: '/orders',
		middleware: [requireFullAccount] as const,
		request: { body: body(Schemas.createOrderSchema) },
		responses: {
			200: json(CreateOrderResponse, 'The new order, and how to pay for it')
		}
	}),
	async c => {
		const result = await OrderLogic.createOrder(c, c.req.valid('json'));
		return c.json(serialize(CreateOrderResponse, result), 200);
	}
);

currentUser.openapi(
	createRoute({
		method: 'post',
		path: '/orders/{id}/confirm-pickup',
		request: { params: idParams },
		responses: { 200: json(OrderResponse, 'The collected order') }
	}),
	async c => {
		const order = await OrderLogic.confirmPickup(c, c.req.valid('param').id);
		return c.json(serialize(OrderResponse, { order }), 200);
	}
);

currentUser.openapi(
	createRoute({
		method: 'post',
		path: '/cards/authorize',
		request: { body: body(Schemas.authorizeCardBodySchema) },
		responses: { 200: json(CardAuthorization, 'Where to add the card') }
	}),
	async c => {
		const { orderId } = c.req.valid('json');

		// orderId is optional again, to ensure that users can add a payment method
		// without placing an order first. Sadly this means that we still have to
		// find a way to inform them of the unrefundable 50 naira tokenization
		// charge. In the future, we may consider permanently disabling this
		// flow. - Korede

		const result = await CardLogic.authorizeCard(c, { orderId });
		return c.json(serialize(CardAuthorization, result), 200);
	}
);

currentUser.openapi(
	createRoute({
		method: 'delete',
		path: '/cards/{cardId}',
		request: { params: z.object({ cardId: z.string() }) },
		responses: noContent
	}),
	async c => {
		await CardLogic.deleteCard(c, { cardId: c.req.valid('param').cardId });
		return c.body(null, 204);
	}
);

const WatchlistResponse = z.object({ watchlist: z.array(WatchlistItem) });

currentUser.openapi(
	createRoute({
		method: 'get',
		path: '/watchlist',
		responses: { 200: json(WatchlistResponse, "The user's watchlist") }
	}),
	async c => {
		const watchlist = await c.var.prisma.user
			.findUnique({ where: { id: c.var.auth!.id } })
			.watchlist({
				select: {
					userId: true,
					productId: true,
					product: {
						select: { ...Shapes.product, store: { select: Shapes.store } }
					}
				}
			});
		return c.json(
			serialize(WatchlistResponse, { watchlist: watchlist ?? [] }),
			200
		);
	}
);

const WatchlistProductResponse = z.object({
	watchlistProduct: WatchlistProduct
});

currentUser.openapi(
	createRoute({
		method: 'post',
		path: '/watchlist',
		request: { body: body(Schemas.addToWatchlistBodySchema) },
		responses: { 200: json(WatchlistProductResponse, 'The added product') }
	}),
	async c => {
		const watchlistProduct = await ProductLogic.addToWatchlist(c, {
			productId: c.req.valid('json').productId
		});
		return c.json(
			serialize(WatchlistProductResponse, { watchlistProduct }),
			200
		);
	}
);

const PushTokensResponse = z.object({ pushTokens: z.array(UserPushToken) });
const PushTokenResponse = z.object({ pushToken: UserPushToken });

currentUser.openapi(
	createRoute({
		method: 'get',
		path: '/push-tokens',
		responses: { 200: json(PushTokensResponse, "The user's push tokens") }
	}),
	async c => {
		const pushTokens = await c.var.prisma.userPushToken.findMany({
			where: { userId: c.var.auth!.id }
		});
		return c.json(serialize(PushTokensResponse, { pushTokens }), 200);
	}
);

currentUser.openapi(
	createRoute({
		method: 'post',
		path: '/push-tokens',
		request: { body: body(Schemas.savePushTokenBodySchema) },
		responses: { 200: json(PushTokenResponse, 'The saved push token') }
	}),
	async c => {
		const { token, type } = c.req.valid('json');

		const pushToken = await c.var.prisma.userPushToken.upsert({
			where: {
				userId_token: { userId: c.var.auth!.id, token }
			},
			update: { type },
			create: {
				token,
				type,
				user: { connect: { id: c.var.auth!.id } }
			}
		});

		return c.json(serialize(PushTokenResponse, { pushToken }), 200);
	}
);

currentUser.openapi(
	createRoute({
		method: 'delete',
		path: '/push-tokens/{token}',
		request: {
			params: z.object({ token: z.string() }),
			body: body(Schemas.deletePushTokenBodySchema)
		},
		responses: { 200: json(PushTokenResponse, 'The removed push token') }
	}),
	async c => {
		const pushToken = await c.var.prisma.userPushToken.delete({
			where: {
				userId_token: {
					userId: c.var.auth!.id,
					token: c.req.valid('param').token
				},
				type: c.req.valid('json').type
			}
		});

		return c.json(serialize(PushTokenResponse, { pushToken }), 200);
	}
);

const SessionsResponse = z.object({ sessions: z.array(Session) });

currentUser.openapi(
	createRoute({
		method: 'get',
		path: '/sessions',
		responses: { 200: json(SessionsResponse, "The user's active sessions") }
	}),
	async c => {
		const sessions = await UserLogic.getCurrentUserSessions(c);
		return c.json(serialize(SessionsResponse, { sessions }), 200);
	}
);

currentUser.openapi(
	createRoute({
		method: 'delete',
		path: '/sessions',
		responses: { 200: json(Message, 'Every session was revoked') }
	}),
	async c => {
		await UserLogic.revokeCurrentUserSessions(c);
		return c.json({ message: 'All sessions revoked' }, 200);
	}
);

currentUser.openapi(
	createRoute({
		method: 'delete',
		path: '/sessions/{id}',
		request: { params: idParams },
		responses: { 200: json(Message, 'The session was revoked') }
	}),
	async c => {
		await UserLogic.revokeCurrentUserSession(c, c.req.valid('param').id);
		return c.json({ message: 'Session revoked' }, 200);
	}
);

export default currentUser;
