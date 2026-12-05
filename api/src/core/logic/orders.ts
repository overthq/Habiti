import type { Context } from 'hono';

import {
	OrderStatus,
	ProductStatus,
	PushTokenType,
	type Card,
	type Cart,
	type CartProduct,
	type Order,
	type Product
} from '../../generated/prisma/client';

import * as CardLogic from './cards';
import * as PaymentLogic from './payments';

import * as OrderData from '../data/orders';
import * as CartData from '../data/carts';
import * as PushTokenData from '../data/pushTokens';
import * as Shapes from '../data/shapes';

import { calculatePaystackFee, calculateHabitiFee } from './carts';
import type { CreateOrderBody } from '../validations/rest';
import type { AppEnv } from '../../types/hono';
import { track } from '../analytics';
import { LogicError } from './errors';
import { assertStoreScope, requireUser } from './permissions';
import {
	orderFiltersToPrismaClause,
	type OrderFilters
} from '../../utils/queries';
import { NotificationType } from '../notifications';
import { runSerializable } from '../../utils/prisma';

export const createOrder = async (
	c: Context<AppEnv>,
	input: CreateOrderBody
) => {
	const auth = requireUser(c);
	const cart = await CartData.getCartById(c.var.prisma, input.cartId);

	if (!cart) {
		throw new LogicError('CartNotFound');
	}

	validateCart(cart, auth.id);

	const card = input.cardId
		? await c.var.prisma.card.findUnique({
				where: { id: input.cardId, userId: auth.id },
				omit: { authorizationCode: false }
			})
		: null;

	if (input.cardId && !card) {
		throw new LogicError('CardNotFound');
	}

	const { storeId, products, total } = cart;
	const transactionFee = calculatePaystackFee(total);
	const serviceFee = calculateHabitiFee();

	// All orders start as PaymentPending. Revenue is only tracked
	// once payment is confirmed and the order transitions to Pending.
	const { order, stock } = await c.var.prisma.$transaction(async tx => {
		const store = await tx.store.update({
			where: { id: storeId },
			data: { orderCount: { increment: 1 } },
			select: { orderCount: true }
		});

		const order = await tx.order.create({
			data: {
				userId: auth.id,
				storeId,
				serialNumber: store.orderCount,
				status: OrderStatus.PaymentPending,
				total,
				transactionFee,
				serviceFee,
				products: {
					createMany: {
						data: products.map(({ productId, product, quantity }) => ({
							productId,
							unitPrice: product.unitPrice,
							quantity
						}))
					}
				}
			},
			select: Shapes.order
		});

		await tx.cart.delete({ where: { id: cart.id } });

		const stock = await OrderData.decrementProductQuantities(tx, { products });

		return { order, stock };
	});

	await notifyLowStock(c, storeId, products, stock);

	// Payment starts once the order exists, so its id can go in the metadata
	// that webhooks identify it by.
	let cardAuthorizationData;

	if (card) {
		await chargeCard(c, card, order);
	} else {
		cardAuthorizationData = await CardLogic.authorizeCard(c, {
			orderId: order.id
		});
	}

	track(c, 'order_created', storeId, {
		orderId: order.id,
		amount: total,
		productCount: products.length,
		productIds: products.map(p => p.productId)
	});

	return { order, cardAuthorizationData };
};

const LOW_STOCK_THRESHOLD = 5;

const notifyLowStock = async (
	c: Context<AppEnv>,
	storeId: string,
	ordered: { productId: string; quantity: number }[],
	stock: Product[]
) => {
	const orderedQuantities = new Map(
		ordered.map(p => [p.productId, p.quantity])
	);

	const justRanLow = stock.filter(({ id, quantity }) => {
		const before = quantity + (orderedQuantities.get(id) ?? 0);
		return quantity < LOW_STOCK_THRESHOLD && before >= LOW_STOCK_THRESHOLD;
	});

	if (justRanLow.length === 0) return;

	const recipientTokens = await PushTokenData.getStorePushTokens(
		c.var.prisma,
		storeId
	);

	if (recipientTokens.length === 0) return;

	for (const product of justRanLow) {
		c.var.services.notifications.queueNotification({
			type: NotificationType.LowStock,
			data: {
				productId: product.id,
				productName: product.name,
				quantity: product.quantity
			},
			recipientTokens
		});
	}
};

const chargeCard = async (
	c: Context<AppEnv>,
	card: Pick<Card, 'email' | 'authorizationCode'>,
	order: Pick<Order, 'id' | 'total' | 'transactionFee' | 'serviceFee'>
) => {
	try {
		await PaymentLogic.chargeAuthorization(c, {
			email: card.email,
			amount: String(order.total + order.transactionFee + order.serviceFee),
			authorizationCode: card.authorizationCode,
			metadata: { orderId: order.id }
		});
	} catch (error) {
		c.var.logger.error(
			{ err: error, orderId: order.id },
			'order.charge_authorization_failed'
		);

		throw new LogicError('PaymentFailed');
	}
};

const validateCart = (
	cart: Cart & { products: (CartProduct & { product: Product })[] },
	userId: string
) => {
	if (cart.products.length === 0) {
		throw new LogicError('CartEmpty');
	}

	if (cart.userId !== null && cart.userId !== userId) {
		throw new LogicError('Forbidden');
	}

	for (const { product, quantity } of cart.products) {
		if (product.status !== ProductStatus.Active) {
			throw new LogicError('ProductNotFound');
		}

		if (product.storeId !== cart.storeId) {
			throw new LogicError('ProductStoreMismatch');
		}

		if (product.quantity < quantity) {
			throw new LogicError('InsufficientStock');
		}
	}
};

interface UpdateOrderStatusInput {
	orderId: string;
	status: OrderStatus;
}

export const updateOrderStatus = async (
	c: Context<AppEnv>,
	{ orderId, status }: UpdateOrderStatusInput
) => {
	const order = await runSerializable(c.var.prisma, async tx => {
		const current = await tx.order.findUnique({
			where: { id: orderId },
			include: { products: true }
		});

		if (!current) {
			throw new LogicError('OrderNotFound');
		}

		assertStoreScope(c, current.storeId);

		// Only a confirmed charge moves the money, so a store cannot declare an
		// order paid itself.
		if (
			current.status === OrderStatus.PaymentPending &&
			status === OrderStatus.Pending &&
			!c.var.isAdmin
		) {
			throw new LogicError('OrderInvalidStatusTransition');
		}

		validateStatusTransition(current.status, status);

		if (status === OrderStatus.Cancelled) {
			await OrderData.restoreProductQuantities(tx, {
				products: current.products
			});
		}

		return OrderData.updateOrderStatus(tx, current, status);
	});

	announceOrderStatus(c, order);

	return OrderData.getOrderById(c.var.prisma, order.id, c.var.isAdmin);
};

const VALID_ORDER_STATUS_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
	[OrderStatus.PaymentPending]: [OrderStatus.Pending, OrderStatus.Cancelled],
	[OrderStatus.Pending]: [OrderStatus.ReadyForPickup, OrderStatus.Cancelled],
	[OrderStatus.ReadyForPickup]: [OrderStatus.Completed, OrderStatus.Cancelled],
	[OrderStatus.Completed]: [],
	[OrderStatus.Cancelled]: []
};

const validateStatusTransition = (from: OrderStatus, to: OrderStatus) => {
	if (!VALID_ORDER_STATUS_TRANSITIONS[from].includes(to)) {
		throw new LogicError('OrderInvalidStatusTransition');
	}
};

export const getOrderById = async (c: Context<AppEnv>, orderId: string) => {
	const auth = requireUser(c);

	const order = await OrderData.getOrderById(
		c.var.prisma,
		orderId,
		c.var.isAdmin
	);

	if (!order) {
		throw new LogicError('OrderNotFound');
	}

	const userOwnsOrder = order.userId === auth.id;
	const storeOwnsOrder = order.storeId === c.var.storeId;

	if (!c.var.isAdmin && !userOwnsOrder && !storeOwnsOrder) {
		throw new LogicError('Forbidden');
	}

	track(c, 'order_viewed', order.storeId, { orderId: order.id });

	return order;
};

export const confirmPickup = async (c: Context<AppEnv>, orderId: string) => {
	const auth = requireUser(c);

	const order = await runSerializable(c.var.prisma, async tx => {
		const current = await tx.order.findUnique({ where: { id: orderId } });

		if (!current) {
			throw new LogicError('OrderNotFound');
		}

		if (current.userId !== auth.id) {
			throw new LogicError('Forbidden');
		}

		validateStatusTransition(current.status, OrderStatus.Completed);

		return OrderData.updateOrderStatus(tx, current, OrderStatus.Completed);
	});

	announceOrderStatus(c, order);

	return OrderData.getOrderById(c.var.prisma, order.id, c.var.isAdmin);
};

export const getOrders = async (c: Context<AppEnv>, filters?: OrderFilters) => {
	const { where, orderBy } = orderFiltersToPrismaClause(filters);

	return c.var.prisma.order.findMany({
		where,
		orderBy: orderBy ?? { createdAt: 'desc' },
		select: {
			...Shapes.order,
			store: { select: Shapes.adminStore },
			user: { select: Shapes.adminUser }
		}
	});
};

const NOTIFICATION_BY_STATUS: Partial<Record<OrderStatus, NotificationType>> = {
	[OrderStatus.ReadyForPickup]: NotificationType.ReadyForPickup,
	[OrderStatus.Cancelled]: NotificationType.OrderCancelled,
	[OrderStatus.Completed]: NotificationType.OrderCompleted
};

const announceOrderStatus = (
	c: Context<AppEnv>,
	order: Awaited<ReturnType<typeof OrderData.updateOrderStatus>>
) => {
	track(c, 'order_status_updated', order.storeId, {
		orderId: order.id,
		amount: order.total,
		status: order.status
	});

	const type = NOTIFICATION_BY_STATUS[order.status];
	const pushToken = order.user.pushTokens[0];

	if (type && pushToken) {
		c.var.services.notifications.queueNotification({
			type,
			data: { orderId: order.id, storeName: order.store.name },
			recipientTokens: [pushToken.token]
		});
	}
};

// Paystack Checkout keeps a transfer open for about 30 minutes; 5 more cover a
// transfer that lands at the end of it.
const PAYMENT_WINDOW_MINUTES = 35;
const PICKUP_CONFIRMATION_DAYS = 5;

export const expirePendingPayments = async (c: Context<AppEnv>) => {
	const cutoff = new Date(Date.now() - PAYMENT_WINDOW_MINUTES * 60_000);

	const stale = await c.var.prisma.order.findMany({
		where: { status: OrderStatus.PaymentPending, createdAt: { lt: cutoff } },
		include: {
			products: true,
			store: { select: { name: true } },
			user: {
				include: { pushTokens: { where: { type: PushTokenType.Shopper } } }
			}
		}
	});

	let expired = 0;

	for (const order of stale) {
		// A charge may have paid the order since the query above. Re-check in
		// the same transaction as the restock so it is never unwound.
		const cancelled = await runSerializable(c.var.prisma, async tx => {
			const current = await tx.order.findUnique({ where: { id: order.id } });

			if (current?.status !== OrderStatus.PaymentPending) return false;

			await OrderData.restoreProductQuantities(tx, {
				products: order.products
			});
			await OrderData.updateOrderStatus(tx, current, OrderStatus.Cancelled);

			return true;
		});

		if (!cancelled) continue;

		expired++;

		if (order.user.pushTokens.length > 0) {
			await c.var.services.notifications.queueNotification({
				type: NotificationType.OrderCancelled,
				data: { orderId: order.id, storeName: order.store.name },
				recipientTokens: order.user.pushTokens.map(({ token }) => token)
			});
		}
	}

	c.var.logger.info({ found: stale.length, expired }, 'orders.unpaid_expired');
};

export const completeStalePickups = async (c: Context<AppEnv>) => {
	const cutoff = new Date(
		Date.now() - PICKUP_CONFIRMATION_DAYS * 24 * 60 * 60_000
	);

	const stale = await c.var.prisma.order.findMany({
		where: {
			status: OrderStatus.ReadyForPickup,
			readyForPickupAt: { lt: cutoff }
		},
		select: { id: true }
	});

	let completed = 0;

	for (const { id } of stale) {
		const done = await runSerializable(c.var.prisma, async tx => {
			const current = await tx.order.findUnique({ where: { id } });

			if (current?.status !== OrderStatus.ReadyForPickup) return false;

			await OrderData.updateOrderStatus(tx, current, OrderStatus.Completed);

			return true;
		});

		if (done) completed++;
	}

	c.var.logger.info(
		{ found: stale.length, completed },
		'orders.stale_pickups_completed'
	);
};
