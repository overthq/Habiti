import {
	AccountKind,
	LedgerReason,
	OrderStatus
} from '../../generated/prisma/client';
import { LogicError } from '../logic/errors';
import { moveMoney } from './ledger';
import type { PrismaClient, TransactionClient } from '../../config/prisma';
import * as Shapes from './shapes';

interface DecrementProductQuantitiesParams {
	products: { productId: string; quantity: number }[];
}

/**
 * Atomic check-and-decrement: a single `updateMany` with `quantity >= q`
 * means concurrent orders for the last unit can't both succeed — the loser
 * matches 0 rows and we throw. Must run inside a `prisma.$transaction` block.
 */
export const decrementProductQuantities = async (
	prisma: TransactionClient,
	params: DecrementProductQuantitiesParams
) => {
	for (const { productId, quantity } of params.products) {
		const res = await prisma.product.updateMany({
			where: { id: productId, quantity: { gte: quantity } },
			data: { quantity: { decrement: quantity } }
		});

		if (res.count === 0) {
			throw new LogicError('ProductInsufficientStock');
		}
	}

	const productIds = params.products.map(p => p.productId);

	const updated = await prisma.product.findMany({
		where: { id: { in: productIds } }
	});

	return updated;
};

interface RestoreProductQuantitiesParams {
	products: { productId: string; quantity: number }[];
}

export const restoreProductQuantities = async (
	prisma: TransactionClient,
	params: RestoreProductQuantitiesParams
) => {
	for (const { productId, quantity } of params.products) {
		await prisma.product.update({
			where: { id: productId },
			data: { quantity: { increment: quantity } }
		});
	}
};

interface OrderBeforeUpdate {
	id: string;
	storeId: string;
	userId: string;
	total: number;
	serviceFee: number;
	status: OrderStatus;
}

export const recordOrderPayment = async (
	tx: TransactionClient,
	order: Omit<OrderBeforeUpdate, 'status'>,
	webhookEventId?: string | null
) => {
	const payment = await moveMoney(tx, {
		key: `order:${order.id}:paid`,
		reason: LedgerReason.OrderPaid,
		amount: BigInt(order.total),
		from: { kind: AccountKind.PlatformCash },
		to: { kind: AccountKind.Unrealized, storeId: order.storeId },
		description: 'Payment confirmed',
		orderId: order.id,
		webhookEventId
	});

	if (payment && order.serviceFee > 0) {
		await moveMoney(tx, {
			key: `order:${order.id}:paid:fee`,
			reason: LedgerReason.OrderPaid,
			amount: BigInt(order.serviceFee),
			from: { kind: AccountKind.PlatformCash },
			to: { kind: AccountKind.PlatformFeeRevenue },
			description: 'Service fee',
			orderId: order.id,
			webhookEventId
		});
	}

	return payment;
};

// Changes an order's status and moves the store's money to match, in the
// caller's transaction, so an order can never advance without its money.
export const updateOrderStatus = async (
	tx: TransactionClient,
	order: OrderBeforeUpdate,
	status: OrderStatus
) => {
	const updated = await tx.order.update({
		where: { id: order.id },
		data: {
			status,
			...(status === OrderStatus.ReadyForPickup && {
				readyForPickupAt: new Date()
			})
		},
		include: {
			products: { include: { product: true } },
			store: true,
			user: { include: { pushTokens: true } }
		}
	});

	const unrealized = { kind: AccountKind.Unrealized, storeId: order.storeId };

	if (
		status === OrderStatus.Pending &&
		order.status === OrderStatus.PaymentPending
	) {
		await recordOrderPayment(tx, order);
	} else if (status === OrderStatus.Completed) {
		await moveMoney(tx, {
			key: `order:${order.id}:completed`,
			reason: LedgerReason.OrderCompleted,
			amount: BigInt(order.total),
			from: unrealized,
			to: { kind: AccountKind.Available, storeId: order.storeId },
			description: 'Order completed',
			orderId: order.id
		});
	} else if (
		status === OrderStatus.Cancelled &&
		order.status !== OrderStatus.PaymentPending
	) {
		await moveMoney(tx, {
			key: `order:${order.id}:refunded`,
			reason: LedgerReason.OrderCancelledBeforeCompletion,
			amount: BigInt(order.total),
			from: unrealized,
			to: { kind: AccountKind.CustomerCredit, userId: order.userId },
			description: 'Order cancelled — refund',
			orderId: order.id
		});
	}

	return updated;
};

export const getOrderById = async (
	prisma: PrismaClient | TransactionClient,
	orderId: string,
	admin: boolean
) => {
	const order = await prisma.order.findUnique({
		where: { id: orderId },
		select: {
			...Shapes.order,
			store: {
				select: {
					...(admin ? Shapes.adminStore : Shapes.store),
					addresses: { select: Shapes.address, take: 1 }
				}
			},
			user: { select: admin ? Shapes.adminUser : Shapes.publicUser },
			products: {
				select: {
					...Shapes.orderProduct,
					product: { select: admin ? Shapes.adminProduct : Shapes.product }
				}
			}
		}
	});

	return order;
};
