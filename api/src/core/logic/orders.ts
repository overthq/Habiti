import type { Context } from 'hono';

import {
	OrderStatus,
	UserPushToken,
	Cart,
	CartProduct,
	Product,
	ProductStatus
} from '../../generated/prisma/client';

import * as CardLogic from './cards';
import * as PaymentLogic from './payments';

import * as OrderData from '../data/orders';
import * as CartData from '../data/carts';
import * as PushTokenData from '../data/pushTokens';

import { calculatePaystackFee, calculateHabitiFee } from './carts';
import { createOrderSchema, updateOrderSchema } from '../validations/rest';
import type { AppEnv } from '../../types/hono';
import { InitializeTransactionResponse } from '../../lib/paystack';
import { LogicError, LogicErrorCode } from './errors';
import { assertStoreScope } from './permissions';
import { OrderFilters } from '../../utils/queries';
import { NotificationType } from '../notifications';
import { runSerializable } from '../../utils/prisma';

interface CreateOrderInput {
	cartId: string;
	cardId?: string | undefined;
}

export const createOrder = async (
	c: Context<AppEnv>,
	input: CreateOrderInput
) =>
	c.var.tracer.startSpan('order.create', async () => createOrderImpl(c, input));

const createOrderImpl = async (c: Context<AppEnv>, input: CreateOrderInput) => {
	const { data: validatedInput, success } = createOrderSchema.safeParse(input);

	if (!c.var.auth?.id) {
		throw new LogicError(LogicErrorCode.NotAuthenticated);
	}

	if (!success) {
		throw new LogicError(LogicErrorCode.ValidationFailed);
	}

	const { cartId, cardId } = validatedInput;

	const cart = await CartData.getCartById(c.var.prisma, cartId);

	if (!cart) {
		throw new LogicError(LogicErrorCode.CartNotFound);
	}

	validateCart(cart, c.var.auth.id);

	const card = cardId
		? await c.var.prisma.card.findUnique({
				where: { id: cardId, userId: c.var.auth.id },
				omit: { authorizationCode: false }
			})
		: null;

	if (cardId && !card) {
		throw new LogicError(LogicErrorCode.CardNotFound);
	}

	const { orderData, total } = OrderData.getOrderData(cart.products);
	const transactionFee = calculatePaystackFee(total);
	const serviceFee = calculateHabitiFee();
	const userId = c.var.auth.id;
	const storeId = cart.storeId;

	// All orders start as PaymentPending. Revenue is only tracked
	// once payment is confirmed and the order transitions to Pending.
	const { order, updatedProducts } = await c.var.prisma.$transaction(
		async prisma => {
			const store = await OrderData.incrementStoreOrderCount(prisma, {
				storeId
			});

			const newOrder = await OrderData.createOrderWithProducts(prisma, {
				userId,
				storeId,
				serialNumber: store.orderCount,
				orderData,
				total,
				transactionFee,
				serviceFee,
				status: OrderStatus.PaymentPending
			});

			await CartData.deleteCartById(prisma, cart.id);

			const updated = await OrderData.decrementProductQuantities(prisma, {
				products: cart.products.map(p => ({
					productId: p.productId,
					quantity: p.quantity
				}))
			});

			return { order: newOrder, updatedProducts: updated };
		}
	);

	// Notify merchants about products that just crossed the low stock threshold
	const LOW_STOCK_THRESHOLD = 5;
	const cartQuantities = new Map(
		cart.products.map(p => [p.productId, p.quantity])
	);
	const lowStockProducts = updatedProducts.filter(p => {
		const orderedQty = cartQuantities.get(p.id) ?? 0;
		return (
			p.quantity < LOW_STOCK_THRESHOLD &&
			p.quantity + orderedQty >= LOW_STOCK_THRESHOLD
		);
	});

	if (lowStockProducts.length > 0) {
		const pushTokens = await PushTokenData.getStorePushTokens(
			c.var.prisma,
			storeId
		);

		if (pushTokens.length > 0) {
			for (const product of lowStockProducts) {
				c.var.services.notifications.queueNotification({
					type: NotificationType.LowStock,
					data: {
						productId: product.id,
						productName: product.name,
						quantity: product.quantity
					},
					recipientTokens: pushTokens
				});
			}
		}
	}

	// Initiate payment after the order is persisted so the orderId
	// can be passed as metadata for webhook identification.
	let cardAuthorizationData: InitializeTransactionResponse['data'] | undefined =
		undefined;

	if (card) {
		try {
			await PaymentLogic.chargeAuthorization(c, {
				email: card.email,
				amount: String(total + transactionFee + serviceFee),
				authorizationCode: card.authorizationCode,
				metadata: { orderId: order.id }
			});
		} catch (error) {
			c.var.logger.error(
				{ err: error, orderId: order.id },
				'order.charge_authorization_failed'
			);

			throw new LogicError(LogicErrorCode.PaymentFailed);
		}
	} else {
		cardAuthorizationData = await CardLogic.authorizeCard(c, {
			orderId: order.id
		});
	}

	c.var.services.analytics.track({
		event: 'order_created',
		distinctId: userId,
		properties: {
			orderId: order.id,
			amount: order.total,
			productCount: cart.products.length,
			productIds: cart.products.map(p => p.productId)
		},
		groups: { store: storeId }
	});

	return {
		order,
		...(cardAuthorizationData ? { cardAuthorizationData } : {})
	};
};

const validateCart = (
	cart: Cart & { products: (CartProduct & { product: Product })[] },
	userId: string
) => {
	if (!cart) {
		throw new LogicError(LogicErrorCode.CartNotFound);
	}

	if (cart.products.length === 0) {
		throw new Error(LogicErrorCode.CartEmpty);
	}

	if (cart.userId !== null && cart.userId !== userId) {
		throw new LogicError(LogicErrorCode.Forbidden);
	}

	for (const { product, quantity } of cart.products) {
		if (product.status !== ProductStatus.Active) {
			throw new LogicError(LogicErrorCode.ProductNotFound);
		}

		if (product.storeId !== cart.storeId) {
			throw new LogicError(LogicErrorCode.ProductStoreMismatch);
		}

		if (product.quantity < quantity) {
			throw new LogicError(LogicErrorCode.InsufficientStock);
		}
	}
};

export interface UpdateOrderStatusInput {
	orderId: string;
	status: OrderStatus;
}

export const updateOrderStatus = async (
	c: Context<AppEnv>,
	input: UpdateOrderStatusInput
) =>
	c.var.tracer.startSpan(
		'order.updateStatus',
		async () => updateOrderStatusImpl(c, input),
		{ status: input.status }
	);

const updateOrderStatusImpl = async (
	c: Context<AppEnv>,
	input: UpdateOrderStatusInput
) => {
	const { data: validatedInput, success } = updateOrderSchema.safeParse(input);

	if (!c.var.auth?.id) {
		throw new LogicError(LogicErrorCode.NotAuthenticated);
	}

	if (!success) {
		throw new LogicError(LogicErrorCode.ValidationFailed);
	}

	const { orderId, status } = validatedInput;

	const updatedOrder = await runSerializable(c.var.prisma, async tx => {
		const currentOrder = await OrderData.getOrderByIdWithProducts(tx, orderId);

		if (!currentOrder) {
			throw new LogicError(LogicErrorCode.OrderNotFound);
		}

		assertStoreScope(c, currentOrder.storeId);

		// Only a confirmed charge moves the money, so a store cannot declare an
		// order paid itself.
		if (
			currentOrder.status === OrderStatus.PaymentPending &&
			status === OrderStatus.Pending &&
			!c.var.isAdmin
		) {
			throw new LogicError(LogicErrorCode.OrderInvalidStatusTransition);
		}

		validateStatusTransition(currentOrder.status, status);

		if (status === OrderStatus.Cancelled) {
			await OrderData.restoreProductQuantities(tx, {
				products: currentOrder.products.map(p => ({
					productId: p.productId,
					quantity: p.quantity
				}))
			});
		}

		return OrderData.updateOrderStatus(tx, currentOrder, status);
	});

	updateOrderHooks(c, {
		storeName: updatedOrder.store.name,
		pushToken: updatedOrder.user.pushTokens[0] ?? undefined,
		orderId: updatedOrder.id,
		userId: c.var.auth.id,
		storeId: updatedOrder.storeId,
		amount: updatedOrder.total,
		status
	});

	return OrderData.getOrderById(c.var.prisma, updatedOrder.id, c.var.isAdmin);
};

const VALID_ORDER_STATUS_TRANSITIONS_MAP: Record<OrderStatus, OrderStatus[]> = {
	[OrderStatus.PaymentPending]: [OrderStatus.Pending, OrderStatus.Cancelled],
	[OrderStatus.Pending]: [OrderStatus.ReadyForPickup, OrderStatus.Cancelled],
	[OrderStatus.ReadyForPickup]: [OrderStatus.Completed, OrderStatus.Cancelled],
	[OrderStatus.Completed]: [],
	[OrderStatus.Cancelled]: []
} as const;

const validateStatusTransition = (
	currentStatus: OrderStatus,
	newStatus: OrderStatus
): void => {
	const allowedTransitions =
		VALID_ORDER_STATUS_TRANSITIONS_MAP[currentStatus] || [];

	if (!allowedTransitions.includes(newStatus)) {
		throw new LogicError(LogicErrorCode.OrderInvalidStatusTransition);
	}
};

export const getOrderById = async (c: Context<AppEnv>, orderId: string) => {
	if (!c.var.auth?.id) {
		throw new LogicError(LogicErrorCode.NotAuthenticated);
	}

	const order = await OrderData.getOrderById(
		c.var.prisma,
		orderId,
		c.var.isAdmin
	);

	if (!order) {
		throw new LogicError(LogicErrorCode.OrderNotFound);
	}

	const userOwnsOrder = order.userId === c.var.auth.id;
	const storeOwnsOrder = order.storeId === c.var.storeId;

	if (!c.var.isAdmin && !userOwnsOrder && !storeOwnsOrder) {
		throw new LogicError(LogicErrorCode.Forbidden);
	}

	c.var.services.analytics.track({
		event: 'order_viewed',
		distinctId: c.var.auth.id,
		properties: {
			orderId: order.id
		},
		groups: { store: order.storeId }
	});

	return order;
};

export const confirmPickup = async (c: Context<AppEnv>, orderId: string) => {
	if (!c.var.auth?.id) {
		throw new LogicError(LogicErrorCode.NotAuthenticated);
	}

	const currentOrder = await OrderData.getOrderByIdWithStore(
		c.var.prisma,
		orderId
	);

	if (!currentOrder) {
		throw new LogicError(LogicErrorCode.OrderNotFound);
	}

	if (currentOrder.userId !== c.var.auth.id) {
		throw new LogicError(LogicErrorCode.Forbidden);
	}

	validateStatusTransition(currentOrder.status, OrderStatus.Completed);

	const updatedOrder = await runSerializable(c.var.prisma, tx =>
		OrderData.updateOrderStatus(tx, currentOrder, OrderStatus.Completed)
	);

	updateOrderHooks(c, {
		storeName: updatedOrder.store.name,
		pushToken: updatedOrder.user.pushTokens[0] ?? undefined,
		orderId: updatedOrder.id,
		userId: c.var.auth.id,
		storeId: currentOrder.storeId,
		amount: updatedOrder.total,
		status: OrderStatus.Completed
	});

	return OrderData.getOrderById(c.var.prisma, updatedOrder.id, c.var.isAdmin);
};

export const getOrders = async (c: Context<AppEnv>, filters?: OrderFilters) => {
	return OrderData.getOrders(c.var.prisma, filters);
};

const NotificationTypeByOrderStatus = {
	[OrderStatus.ReadyForPickup]: NotificationType.ReadyForPickup,
	[OrderStatus.Cancelled]: NotificationType.OrderCancelled,
	[OrderStatus.Completed]: NotificationType.OrderCompleted
} as const;

interface UpdateOrderHooksArgs {
	storeName: string;
	pushToken: UserPushToken | undefined;
	orderId: string;
	userId: string;
	storeId: string;
	amount: number;
	status: OrderStatus;
}

export const updateOrderHooks = (
	c: Context<AppEnv>,
	args: UpdateOrderHooksArgs
) => {
	c.var.services.analytics.track({
		event: 'order_status_updated',
		distinctId: args.userId,
		properties: {
			orderId: args.orderId,
			amount: args.amount,
			status: args.status
		},
		groups: { store: args.storeId }
	});

	if (
		args.pushToken &&
		(args.status === OrderStatus.Completed ||
			args.status === OrderStatus.Cancelled ||
			args.status === OrderStatus.ReadyForPickup)
	) {
		c.var.services.notifications.queueNotification({
			type: NotificationTypeByOrderStatus[args.status],
			data: {
				orderId: args.orderId,
				storeName: args.storeName
			},
			recipientTokens: [args.pushToken.token]
		});
	}
};
