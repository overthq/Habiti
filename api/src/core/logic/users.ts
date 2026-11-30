import type { Context } from 'hono';

import {
	AccountKind,
	LedgerReason,
	Prisma
} from '../../generated/prisma/client';
import type { StripUndefined } from '../../utils/objects';

import * as UserData from '../data/users';
import { getCustomerCredit, moveMoney } from '../data/ledger';
import { runSerializable } from '../../utils/prisma';
import * as StoreData from '../data/stores';
import * as OrderData from '../data/orders';
import * as CartData from '../data/carts';
import * as CardData from '../data/cards';
import * as SessionData from '../data/sessions';
import * as Shapes from '../data/shapes';

import { cacheVerificationCode } from './auth';
import { registerBodySchema } from '../validations/rest';
import { env } from '../../config/env';
import type { AppleIdentity } from './apple';

import { EmailType } from '../../services/email';

import type { AppEnv } from '../../types/hono';
import type { CreateUserParams } from '../data/users';
import { LogicError, LogicErrorCode } from './errors';
import { UserFilters } from '../../utils/queries';

export const register = async (c: Context<AppEnv>, args: unknown) => {
	const { data, error } = registerBodySchema.safeParse(args);

	if (error) {
		throw new LogicError(
			LogicErrorCode.ValidationFailed,
			`Malformed input: ${error.message}`
		);
	}

	const existingUser = await UserData.getUserByEmail(c.var.prisma, data.email);

	if (existingUser) {
		throw new LogicError(
			LogicErrorCode.InvalidInput,
			'A user already exists with the specified email'
		);
	}

	const user = await UserData.createUser(c.var.prisma, {
		name: data.name,
		email: data.email
	});

	const code = await cacheVerificationCode(c, data.email);

	const isTestAccount =
		env.TEST_ACCOUNT_EMAIL && data.email === env.TEST_ACCOUNT_EMAIL;

	if (!isTestAccount) {
		c.var.services.email.sendMail({
			emailType: EmailType.NewAccount,
			email: data.email,
			code
		});
	}

	return user;
};

interface LoginInput {
	email: string;
}

export const login = async (c: Context<AppEnv>, input: LoginInput) => {
	const user = await UserData.getUserByEmail(c.var.prisma, input.email);

	if (!user) {
		throw new LogicError(
			LogicErrorCode.UserNotFound,
			'No user exists with the specified email'
		);
	}

	const code = await cacheVerificationCode(c, input.email);

	const isTestAccount =
		env.TEST_ACCOUNT_EMAIL && input.email === env.TEST_ACCOUNT_EMAIL;

	if (!isTestAccount) {
		c.var.services.email.sendMail({
			emailType: EmailType.NewAccount,
			email: input.email,
			code
		});
	}

	return user;
};

export const getUsers = (c: Context<AppEnv>, filters?: UserFilters) => {
	return UserData.getUsers(c.var.prisma, filters);
};

export const getCurrentUser = (c: Context<AppEnv>) => {
	if (!c.var.auth) {
		throw new LogicError(LogicErrorCode.NotAuthenticated);
	}
	return UserData.getUserById(c.var.prisma, c.var.auth.id, Shapes.currentUser);
};

interface UpdateUserInput {
	userId: string;
	name?: string | undefined;
	email?: string | undefined;
}

export const updateUser = async (
	c: Context<AppEnv>,
	input: UpdateUserInput
) => {
	const { userId, ...rest } = input;

	if (!c.var.auth?.id || (userId !== c.var.auth.id && !c.var.isAdmin)) {
		throw new LogicError(LogicErrorCode.Forbidden);
	}

	return UserData.updateUser(
		c.var.prisma,
		userId,
		rest as StripUndefined<typeof rest>,
		c.var.isAdmin ? Shapes.adminUser : Shapes.currentUser
	);
};

export const updateCurrentUser = (
	c: Context<AppEnv>,
	input: Omit<UpdateUserInput, 'userId'>
) => {
	if (!c.var.auth?.id) {
		throw new LogicError(LogicErrorCode.NotAuthenticated);
	}

	return updateUser(c, { ...input, userId: c.var.auth.id });
};

export const deleteCurrentUser = (c: Context<AppEnv>) => {
	if (!c.var.auth?.id) {
		throw new LogicError(LogicErrorCode.NotAuthenticated);
	}

	return deleteUser(c, { userId: c.var.auth.id });
};

interface DeleteUserInput {
	userId: string;
}

export const deleteUser = async (
	c: Context<AppEnv>,
	input: DeleteUserInput
) => {
	const { userId } = input;

	if (!c.var.auth?.id || (userId !== c.var.auth.id && !c.var.isAdmin)) {
		throw new LogicError(LogicErrorCode.Forbidden);
	}

	try {
		return await UserData.deleteUser(c.var.prisma, userId);
	} catch (error) {
		if (error instanceof UserData.OutstandingCreditError) {
			throw new LogicError(LogicErrorCode.OutstandingCredit);
		}

		throw error;
	}
};

export const getCurrentUserCredit = async (c: Context<AppEnv>) => {
	if (!c.var.auth?.id) {
		throw new LogicError(LogicErrorCode.NotAuthenticated);
	}

	const balance = await getCustomerCredit(c.var.prisma, c.var.auth.id);

	return { balance: Number(balance) };
};

export const getUserCredit = async (c: Context<AppEnv>, userId: string) => {
	if (!c.var.isAdmin) {
		throw new LogicError(LogicErrorCode.Forbidden);
	}

	const balance = await getCustomerCredit(c.var.prisma, userId);

	return { balance: Number(balance) };
};

interface WithdrawUserCreditInput {
	userId: string;
	amount: number;
	reference: string;
}

export const withdrawUserCredit = async (
	c: Context<AppEnv>,
	input: WithdrawUserCreditInput
) => {
	if (!c.var.isAdmin) {
		throw new LogicError(LogicErrorCode.Forbidden);
	}

	await runSerializable(c.var.prisma, async tx => {
		await moveMoney(tx, {
			key: `credit:${input.userId}:withdrawn:${input.reference}`,
			reason: LedgerReason.CustomerCreditWithdrawn,
			amount: BigInt(input.amount),
			from: { kind: AccountKind.CustomerCredit, userId: input.userId },
			to: { kind: AccountKind.PlatformCash },
			description: 'Refund paid out to customer'
		});
	});

	const balance = await getCustomerCredit(c.var.prisma, input.userId);

	c.var.services.analytics.track({
		event: 'customer_credit_withdrawn',
		distinctId: c.var.auth?.id ?? 'system',
		properties: {
			userId: input.userId,
			amount: input.amount,
			reference: input.reference
		}
	});

	return { balance: Number(balance) };
};

export const getFollowedStores = (c: Context<AppEnv>) => {
	if (!c.var.auth?.id) {
		throw new LogicError(LogicErrorCode.NotAuthenticated);
	}

	return StoreData.getFollowedStores(c.var.prisma, c.var.auth.id);
};

export const getManagedStores = (c: Context<AppEnv>) => {
	if (!c.var.auth?.id) {
		throw new LogicError(LogicErrorCode.NotAuthenticated);
	}

	return UserData.getManagedStores(c.var.prisma, c.var.auth.id);
};

export const getUserById = (c: Context<AppEnv>, userId: string) => {
	return UserData.getUserById(c.var.prisma, userId, Shapes.adminUser);
};

export const getOrders = (
	c: Context<AppEnv>,
	query: Prisma.OrderFindManyArgs
) => {
	if (!c.var.auth?.id) {
		throw new LogicError(LogicErrorCode.NotAuthenticated);
	}

	return OrderData.getOrdersByUserId(c.var.prisma, c.var.auth.id, query);
};

export const getCarts = (
	c: Context<AppEnv>,
	query: Prisma.CartFindManyArgs
) => {
	if (!c.var.auth?.id) {
		throw new LogicError(LogicErrorCode.NotAuthenticated);
	}

	return CartData.getCartsByUserId(c.var.prisma, c.var.auth.id, query);
};

export const getCards = (c: Context<AppEnv>) => {
	if (!c.var.auth?.id) {
		throw new LogicError(LogicErrorCode.NotAuthenticated);
	}

	return CardData.getCardsByUserId(c.var.prisma, c.var.auth.id);
};

export const getDeliveryAddresses = (c: Context<AppEnv>) => {
	if (!c.var.auth?.id) {
		throw new LogicError(LogicErrorCode.NotAuthenticated);
	}

	return c.var.prisma.address.findMany({
		where: { userId: c.var.auth.id },
		orderBy: { createdAt: 'desc' }
	});
};

export const getUserByEmail = (c: Context<AppEnv>, email: string) => {
	return UserData.getUserByEmail(c.var.prisma, email);
};

export const createUser = (c: Context<AppEnv>, input: CreateUserParams) => {
	return UserData.createUser(c.var.prisma, input);
};

export const createAnonymousUser = (c: Context<AppEnv>) => {
	return UserData.createUser(c.var.prisma, {
		name: 'Guest',
		isAnonymous: true
	});
};

export const mergeAnonymousUser = async (
	c: Context<AppEnv>,
	anonymousUserId: string,
	targetUserId: string
) => {
	const { sessionIds } = await UserData.mergeUsers(
		c.var.prisma,
		anonymousUserId,
		targetUserId
	);

	for (const sessionId of sessionIds) {
		await SessionData.denySession(c.var.redis, sessionId);
	}

	c.var.services.analytics.track({
		event: 'anonymous_user_merged',
		distinctId: targetUserId,
		properties: { anonymousUserId }
	});
};

// Nobody has proven they own a guest's email, so whoever set it loses access
// once the owner signs in with it.
export const claimGuestByEmail = async (c: Context<AppEnv>, userId: string) => {
	await revokeUserSessions(c, userId);

	return UserData.updateUser(
		c.var.prisma,
		userId,
		{ isAnonymous: false },
		Shapes.currentUser
	);
};

export const getAnonymousCaller = async (c: Context<AppEnv>) => {
	if (!c.var.auth?.id || c.var.isAdmin) {
		return null;
	}

	const caller = await UserData.getUserById(
		c.var.prisma,
		c.var.auth.id,
		Shapes.currentUser
	);
	return caller?.isAnonymous ? caller : null;
};

interface SignInWithAppleInput {
	identity: AppleIdentity;
	name?: string | undefined;
	createIfMissing?: boolean | undefined;
}

/**
 * Resolve an Apple identity to a Habiti user:
 * 1. by `appleId` (the stable identifier),
 * 2. by verified email — linking `appleId` onto the existing account,
 * 3. by promoting the caller's anonymous user in place,
 * 4. by creating a fresh user.
 *
 * When the caller is anonymous and the identity resolves to a different
 * existing account, the anonymous user's data is merged into it.
 */
export const signInWithApple = async (
	c: Context<AppEnv>,
	input: SignInWithAppleInput
) => {
	const { identity, name, createIfMissing = true } = input;

	const anonymousCaller = await getAnonymousCaller(c);

	let user = await c.var.prisma.user.findUnique({
		where: { appleId: identity.appleId },
		select: Shapes.currentUser
	});

	// Only link by email when Apple attests the address is verified —
	// otherwise an attacker-controlled Apple ID with someone else's email
	// could take over their account.
	if (!user && identity.email && identity.emailVerified) {
		const byEmail = await c.var.prisma.user.findUnique({
			where: { email: identity.email },
			omit: { appleId: false }
		});

		if (byEmail) {
			if (byEmail.appleId && byEmail.appleId !== identity.appleId) {
				throw new LogicError(
					LogicErrorCode.InvalidCredentials,
					'This email is already linked to a different Apple ID'
				);
			}

			if (byEmail.isAnonymous) await revokeUserSessions(c, byEmail.id);

			user = await UserData.updateUser(
				c.var.prisma,
				byEmail.id,
				{ appleId: identity.appleId, isAnonymous: false },
				Shapes.currentUser
			);
		}
	}

	if (user) {
		if (anonymousCaller && anonymousCaller.id !== user.id) {
			await mergeAnonymousUser(c, anonymousCaller.id, user.id);
		}

		return user;
	}

	if (!createIfMissing) {
		throw new LogicError(
			LogicErrorCode.UserNotFound,
			'No account is linked to this Apple ID'
		);
	}

	const email = identity.emailVerified ? identity.email : null;
	const resolvedName = name?.trim() || '';

	if (anonymousCaller) {
		return UserData.updateUser(
			c.var.prisma,
			anonymousCaller.id,
			{
				appleId: identity.appleId,
				...(email ? { email } : {}),
				...(resolvedName ? { name: resolvedName } : {}),
				isAnonymous: false
			},
			Shapes.currentUser
		);
	}

	return UserData.createUser(c.var.prisma, {
		name: resolvedName,
		email,
		appleId: identity.appleId
	});
};

export const getCurrentUserSessions = (c: Context<AppEnv>) => {
	if (!c.var.auth?.id) {
		throw new LogicError(LogicErrorCode.NotAuthenticated);
	}

	return SessionData.getUserSessions(c.var.prisma, c.var.auth.id);
};

export const revokeCurrentUserSessions = async (c: Context<AppEnv>) => {
	if (!c.var.auth?.id) {
		throw new LogicError(LogicErrorCode.NotAuthenticated);
	}

	await revokeUserSessions(c, c.var.auth.id);
};

const revokeUserSessions = async (c: Context<AppEnv>, userId: string) => {
	const sessions = await SessionData.getUserSessions(c.var.prisma, userId);

	await SessionData.revokeUserSessions(c.var.prisma, userId);
	await Promise.all(
		sessions.map(s => SessionData.denySession(c.var.redis, s.id))
	);
};

export const revokeCurrentUserSession = async (
	c: Context<AppEnv>,
	sessionId: string
) => {
	if (!c.var.auth?.id) {
		throw new LogicError(LogicErrorCode.NotAuthenticated);
	}

	const session = await SessionData.getSessionById(c.var.prisma, sessionId);

	if (!session || session.userId !== c.var.auth.id) {
		throw new LogicError(LogicErrorCode.SessionNotFound);
	}

	await SessionData.revokeSession(c.var.prisma, sessionId);
	await SessionData.denySession(c.var.redis, sessionId);
};
