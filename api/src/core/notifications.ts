import { formatNaira } from '../utils/currency';

export enum NotificationType {
	NewOrder = 'NEW_ORDER',
	PayoutConfirmed = 'PAYOUT_CONFIRMED',
	NewFollower = 'NEW_FOLLOWER',
	OrderCancelled = 'ORDER_CANCELLED',
	OrderCompleted = 'ORDER_COMPLETED',
	PaymentRejected = 'PAYMENT_REJECTED',
	PaymentRefunded = 'PAYMENT_REFUNDED',
	ReadyForPickup = 'READY_FOR_PICKUP',
	LowStock = 'LOW_STOCK'
}

export interface NotificationTemplate {
	title: string;
	body: (data: any) => string;
}

export interface NotificationPayload {
	type: NotificationType;
	data: any;
	recipientTokens: string[];
}

const DASHBOARD_SCHEME = 'habiti-dashboard';
const CONSUMER_SCHEME = 'habiti';

export function getNotificationUrl(
	type: NotificationType,
	data: Record<string, any>
): string | undefined {
	switch (type) {
		case NotificationType.NewOrder:
			return `${DASHBOARD_SCHEME}://orders/${data.orderId}`;
		case NotificationType.PayoutConfirmed:
			return data.transactionId
				? `${DASHBOARD_SCHEME}://store/transactions/${data.transactionId}`
				: `${DASHBOARD_SCHEME}://store/payouts`;
		case NotificationType.LowStock:
			return `${DASHBOARD_SCHEME}://products/${data.productId}`;
		case NotificationType.OrderCancelled:
		case NotificationType.PaymentRejected:
		case NotificationType.PaymentRefunded:
		case NotificationType.OrderCompleted:
		case NotificationType.ReadyForPickup:
			return data.orderId
				? `${CONSUMER_SCHEME}://orders/${data.orderId}`
				: undefined;
		default:
			return undefined;
	}
}

export const notificationTemplates: Record<
	NotificationType,
	NotificationTemplate
> = {
	NEW_ORDER: {
		title: 'New Order Received',
		body: data =>
			`${data.customerName} placed an order worth ${formatNaira(data.amount)}`
	},
	PAYOUT_CONFIRMED: {
		title: 'Payout Successful',
		body: data =>
			`Your payout of ${formatNaira(data.amount)} has been processed`
	},
	NEW_FOLLOWER: {
		title: 'New Store Follower',
		body: data => `${data.followerName} started following your store`
	},
	ORDER_CANCELLED: {
		title: 'Order Cancelled',
		body: data => `Your order from ${data.storeName} has been cancelled`
	},
	PAYMENT_REJECTED: {
		title: 'Transfer not accepted',
		body: () =>
			'Your bank transfer was not accepted. Please try again with the exact amount.'
	},
	PAYMENT_REFUNDED: {
		title: 'Payment refunded',
		body: data => {
			const amount = formatNaira(data.amount);

			if (data.reason === 'AmountMismatch') {
				return `Your payment of ${amount} did not match your order from ${data.storeName}, so we are refunding it`;
			}

			if (data.reason === 'DuplicatePayment') {
				return `You paid twice for your order from ${data.storeName}, so we are refunding ${amount}`;
			}

			return `Your order from ${data.storeName} was cancelled before your payment arrived, so we are refunding ${amount}`;
		}
	},
	ORDER_COMPLETED: {
		title: 'Order Completed',
		body: data => `Your order from ${data.storeName} has been completed`
	},
	READY_FOR_PICKUP: {
		title: 'Order Ready for Pickup',
		body: data => `Your order from ${data.storeName} is ready for pickup`
	},
	LOW_STOCK: {
		title: 'Low Stock Alert',
		body: data =>
			`${data.productName} is running low (${data.quantity} remaining)`
	}
};
