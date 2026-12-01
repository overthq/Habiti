import type { ContentfulStatusCode } from 'hono/utils/http-status';

// The response each code sends. Clients show these messages to people.
export const logicErrors = {
	NotAuthenticated: [401, 'Authentication required'],
	Forbidden: [403, 'Forbidden'],
	CannotManageStore: [403, 'Unauthorized: Cannot manage store'],

	NotFound: [404, 'Not found'],
	UserNotFound: [404, 'User not found'],
	StoreNotFound: [404, 'Store not found'],
	OrderNotFound: [404, 'Order not found'],
	CardNotFound: [404, 'Card not found'],
	CartNotFound: [404, 'Cart not found'],
	AdminNotFound: [404, 'Admin not found'],
	SessionNotFound: [404, 'Session not found'],

	InvalidInput: [400, 'Invalid request'],
	ValidationFailed: [400, 'Invalid request'],
	InvalidCredentials: [401, 'Invalid credentials'],
	InvalidToken: [401, 'Invalid token'],
	TokenExpired: [401, 'Token expired'],
	TokenReused: [401, 'Token reused'],
	EmailTaken: [409, 'Another account uses this email'],
	EmailNotSent: [502, 'We could not send a code. Please try again.'],
	CodeExpired: [400, 'This code has expired. Request a new one.'],
	EmailUpdateNotFound: [410, 'Please start changing your email again'],

	InvalidQuantity: [400, 'Quantity must be greater than 0'],
	NegativeQuantity: [400, 'Quantity cannot be negative'],

	AlreadyFollowing: [409, 'Already following this store'],
	NotFollowing: [409, 'Not following this store'],
	CannotRemoveLastManager: [400, 'Cannot remove the last manager from store'],

	InsufficientFunds: [400, 'Insufficient funds'],
	HasLedgerHistory: [
		409,
		'This record has financial history and cannot be deleted. Archive it instead.'
	],
	OutstandingCredit: [
		409,
		'This account still has an unpaid refund balance. Pay it out before deleting.'
	],
	NoAccountDetails: [400, 'No account details provided'],
	StoreContextRequired: [400, 'Only a store can carry out this action'],

	OrderInvalidStatusTransition: [400, 'Order invalid status transition'],
	OrderNotPayable: [400, 'Order is not in payment pending state'],

	ProductNotFound: [404, 'Product not found'],
	ProductStoreMismatch: [
		403,
		'Unauthorized: Cannot act on products from a different store'
	],
	ProductInvalidRating: [400, 'Product rating must be between 1 and 5'],
	ProductStoreNotFound: [404, 'Store not found'],
	ProductInsufficientStock: [
		409,
		'Insufficient stock for one or more products'
	],

	CartEmpty: [400, 'Cart is empty'],
	InsufficientStock: [409, 'Insufficient stock'],

	PayoutFailed: [500, 'Payout failed'],
	PayoutAccountNotFound: [404, 'Payout account not found'],
	PayoutAccountLimitReached: [
		409,
		'This store already has a payout account. Remove it before adding another.'
	],
	PayoutAccountInUse: [
		409,
		'This account has a payout awaiting confirmation. Try again once it has settled.'
	],
	BankAccountVerificationFailed: [400, 'We could not verify this bank account'],

	PaymentFailed: [402, 'Payment failed']
} as const satisfies Record<string, readonly [ContentfulStatusCode, string]>;

export type LogicErrorCode = keyof typeof logicErrors;

export class LogicError extends Error {
	public readonly code: LogicErrorCode;

	constructor(code: LogicErrorCode) {
		super(logicErrors[code][1]);
		this.name = 'LogicError';
		this.code = code;
	}
}
