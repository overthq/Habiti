import type { Context } from 'hono';

import * as CardData from '../data/cards';
import * as OrderData from '../data/orders';
import * as Shapes from '../data/shapes';
import * as UserData from '../data/users';
import * as PaymentLogic from './payments';

import type { AppEnv } from '../../types/hono';
import { OrderStatus } from '../../generated/prisma/client';
import { LogicError, LogicErrorCode } from './errors';

interface AuthorizeCardInput {
	orderId?: string | undefined;
}

export const authorizeCard = async (
	c: Context<AppEnv>,
	input: AuthorizeCardInput
) => {
	if (!c.var.auth) {
		throw new LogicError(LogicErrorCode.NotAuthenticated);
	}

	const user = await UserData.getUserById(
		c.var.prisma,
		c.var.auth.id,
		Shapes.currentUser
	);

	if (!user?.email) {
		throw new LogicError(
			LogicErrorCode.Forbidden,
			'A full account is required to make payments'
		);
	}

	let amount = 5000;

	if (input.orderId) {
		const order = await OrderData.getOrderById(
			c.var.prisma,
			input.orderId,
			false
		);

		if (!order) {
			throw new LogicError(LogicErrorCode.OrderNotFound);
		} else if (order.userId !== c.var.auth.id) {
			throw new LogicError(LogicErrorCode.Forbidden);
		} else if (order.status !== OrderStatus.PaymentPending) {
			throw new LogicError(LogicErrorCode.OrderNotPayable);
		}

		amount = order.total + order.transactionFee + order.serviceFee;
	}

	const { data } = await PaymentLogic.initialCharge(c, {
		email: user.email,
		amount,
		orderId: input.orderId
	});

	return { id: data.access_code, ...data };
};

export const getCardsByUserId = async (c: Context<AppEnv>, userId: string) => {
	if (!c.var.auth) {
		throw new LogicError(LogicErrorCode.NotAuthenticated);
	}

	if (userId !== c.var.auth.id) {
		throw new LogicError(LogicErrorCode.Forbidden);
	}

	return CardData.getCardsByUserId(c.var.prisma, userId);
};

export const getCardById = async (c: Context<AppEnv>, cardId: string) => {
	const card = await c.var.prisma.card.findUnique({
		where: { id: cardId }
	});

	if (!c.var.auth) {
		throw new LogicError(LogicErrorCode.NotAuthenticated);
	}

	if (!card) {
		throw new LogicError(LogicErrorCode.CardNotFound);
	}

	if (card.userId !== c.var.auth.id) {
		throw new LogicError(LogicErrorCode.Forbidden);
	}

	return card;
};

interface DeleteCardInput {
	cardId: string;
}

export const deleteCard = async (
	c: Context<AppEnv>,
	input: DeleteCardInput
) => {
	const { cardId } = input;

	if (!c.var.auth) {
		throw new LogicError(LogicErrorCode.NotAuthenticated);
	}

	const card = await c.var.prisma.card.findUnique({
		where: { id: cardId }
	});

	if (!card) {
		throw new LogicError(LogicErrorCode.CardNotFound);
	}

	if (card.userId !== c.var.auth.id) {
		throw new LogicError(LogicErrorCode.Forbidden);
	}

	await c.var.prisma.card.delete({ where: { id: cardId } });

	c.var.services.analytics.track({
		event: 'card_deleted',
		distinctId: c.var.auth.id,
		properties: {
			cardId: card.id,
			bank: card.bank,
			cardType: card.cardType,
			last4: card.last4
		}
	});

	return card;
};
