import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';

import {
	AccountKind,
	LedgerReason,
	Prisma
} from '../../generated/prisma/client';
import type { StripUndefined } from '../../utils/objects';
import { timingSafeEqualString } from '../../utils/timingSafe';

import * as UserData from '../data/users';
import { getCustomerCredit, moveMoney } from '../data/ledger';
import { runSerializable } from '../../utils/prisma';
import * as SessionData from '../data/sessions';
import * as Shapes from '../data/shapes';

import { cacheVerificationCode, generateCode } from './auth';
import { registerBodySchema } from '../validations/rest';
import { env } from '../../config/env';
import type { AppleIdentity } from './apple';

import { EmailType } from '../../services/email';

import type { AppEnv } from '../../types/hono';
import { track } from '../analytics';
import { LogicError } from './errors';
import { requireUser } from './permissions';
import {
	userFiltersToPrismaClause,
	type UserFilters
} from '../../utils/queries';

export const register = async (c: Context<AppEnv>, args: unknown) => {
	const { data, error } = registerBodySchema.safeParse(args);

	if (error) {
		throw new LogicError('ValidationFailed');
	}

	const existingUser = await UserData.getUserByEmail(c.var.prisma, data.email);

	if (existingUser) {
		throw new LogicError('InvalidInput');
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
		throw new LogicError('UserNotFound');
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
	const { where, orderBy } = userFiltersToPrismaClause(filters);

	return c.var.prisma.user.findMany({
		where,
		orderBy: orderBy ?? { createdAt: 'desc' },
		select: Shapes.adminUser
	});
};

export const getCurrentUser = async (c: Context<AppEnv>) => {
	const auth = requireUser(c);
	const user = await UserData.getUserById(
		c.var.prisma,
		auth.id,
		Shapes.currentUser
	);

	if (!user) {
		throw new LogicError('UserNotFound');
	}

	return user;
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
		throw new LogicError('Forbidden');
	}

	const changesEmail =
		rest.email &&
		(await UserData.getUserByEmail(c.var.prisma, rest.email))?.id !== userId;

	const user = await UserData.updateUser(
		c.var.prisma,
		userId,
		rest as StripUndefined<typeof rest>,
		c.var.isAdmin ? Shapes.adminUser : Shapes.currentUser
	);

	if (changesEmail) await revokeUserSessions(c, userId);

	return user;
};

export const updateCurrentUser = (
	c: Context<AppEnv>,
	input: Omit<UpdateUserInput, 'userId'>
) => {
	const auth = requireUser(c);

	return updateUser(c, { ...input, userId: auth.id });
};

export const deleteCurrentUser = (c: Context<AppEnv>) => {
	const auth = requireUser(c);

	return deleteUser(c, { userId: auth.id });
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
		throw new LogicError('Forbidden');
	}

	return UserData.deleteUser(c.var.prisma, userId);
};

export const getCurrentUserCredit = async (c: Context<AppEnv>) => {
	const auth = requireUser(c);

	const balance = await getCustomerCredit(c.var.prisma, auth.id);

	return { balance: Number(balance) };
};

export const getUserCredit = async (c: Context<AppEnv>, userId: string) => {
	if (!c.var.isAdmin) {
		throw new LogicError('Forbidden');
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
		throw new LogicError('Forbidden');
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

	track(c, 'customer_credit_withdrawn', null, {
		userId: input.userId,
		amount: input.amount,
		reference: input.reference
	});

	return { balance: Number(balance) };
};

export const getFollowedStores = async (c: Context<AppEnv>) => {
	const auth = requireUser(c);

	const followedStores = await c.var.prisma.storeFollower.findMany({
		where: { followerId: auth.id },
		select: { store: { select: Shapes.store } }
	});

	return followedStores.map(({ store }) => store);
};

export const getManagedStores = async (c: Context<AppEnv>) => {
	const auth = requireUser(c);

	const managedStores = await c.var.prisma.storeManager.findMany({
		where: { managerId: auth.id },
		select: { store: { select: Shapes.store } }
	});

	return managedStores.map(({ store }) => store);
};

export const getUserById = async (c: Context<AppEnv>, userId: string) => {
	const user = await UserData.getUserById(
		c.var.prisma,
		userId,
		Shapes.adminUser
	);

	if (!user) {
		throw new LogicError('UserNotFound');
	}

	return user;
};

export const getOrders = (
	c: Context<AppEnv>,
	query: Prisma.OrderFindManyArgs
) => {
	const auth = requireUser(c);

	return c.var.prisma.order.findMany({
		orderBy: { createdAt: 'desc' },
		...query,
		where: { ...query.where, userId: auth.id },
		select: {
			...Shapes.order,
			store: {
				select: {
					...Shapes.store,
					addresses: { select: Shapes.address, take: 1 }
				}
			},
			products: {
				select: {
					...Shapes.orderProduct,
					product: { select: Shapes.product }
				}
			}
		}
	});
};

export const getCarts = (
	c: Context<AppEnv>,
	query: Prisma.CartFindManyArgs
) => {
	const auth = requireUser(c);

	return c.var.prisma.cart.findMany({
		...query,
		where: { ...query.where, userId: auth.id },
		select: {
			...Shapes.cart,
			products: {
				select: { ...Shapes.cartProduct, product: { select: Shapes.product } }
			},
			store: { select: Shapes.store }
		}
	});
};

export const getCards = (c: Context<AppEnv>) => {
	const auth = requireUser(c);

	return c.var.prisma.card.findMany({
		where: { userId: auth.id },
		orderBy: { createdAt: 'desc' },
		select: Shapes.card
	});
};

export const getDeliveryAddresses = (c: Context<AppEnv>) => {
	const auth = requireUser(c);

	return c.var.prisma.address.findMany({
		where: { userId: auth.id },
		orderBy: { createdAt: 'desc' }
	});
};

export const getUserByEmail = (c: Context<AppEnv>, email: string) => {
	return UserData.getUserByEmail(c.var.prisma, email);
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
				throw new LogicError('InvalidCredentials');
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
		throw new LogicError('UserNotFound');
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
	const auth = requireUser(c);

	return SessionData.getUserSessions(c.var.prisma, auth.id);
};

export const revokeCurrentUserSessions = async (c: Context<AppEnv>) => {
	const auth = requireUser(c);

	await revokeUserSessions(c, auth.id);
};

const revokeUserSessions = async (
	c: Context<AppEnv>,
	userId: string,
	keepSessionId?: string
) => {
	const sessions = await SessionData.getUserSessions(c.var.prisma, userId);

	await SessionData.revokeUserSessions(c.var.prisma, userId, keepSessionId);
	await Promise.all(
		sessions
			.filter(s => s.id !== keepSessionId)
			.map(s => SessionData.denySession(c.var.redis, s.id))
	);
};

export const revokeCurrentUserSession = async (
	c: Context<AppEnv>,
	sessionId: string
) => {
	const auth = requireUser(c);

	const session = await SessionData.getSessionById(c.var.prisma, sessionId);

	if (!session || session.userId !== auth.id) {
		throw new LogicError('SessionNotFound');
	}

	await SessionData.revokeSession(c.var.prisma, sessionId);
	await SessionData.denySession(c.var.redis, sessionId);
};

type PendingEmailUpdate = {
	email: string;
	step: 'current' | 'new';
	sentTo: string;
	code: string;
	expiresAt: number;
};

const EMAIL_UPDATE_TTL_SEC = 30 * 60;
const EMAIL_UPDATE_CODE_TTL_MS = 10 * 60 * 1000;
const MAX_EMAIL_UPDATE_ATTEMPTS = 5;

export const UPDATE_EMAIL_KEY_PREFIX = 'update-email:';

const emailUpdateKey = (userId: string) =>
	`${UPDATE_EMAIL_KEY_PREFIX}${userId}`;
const emailUpdateAttemptsKey = (userId: string) =>
	`update-email-attempts:${userId}`;

export const startEmailUpdate = async (c: Context<AppEnv>, email: string) => {
	const user = await getRequiredUser(c);
	const usesTestAccount =
		env.TEST_ACCOUNT_EMAIL &&
		[email, user.email].includes(env.TEST_ACCOUNT_EMAIL);

	if (usesTestAccount) {
		throw new LogicError('Forbidden');
	}

	if (await UserData.getUserByEmail(c.var.prisma, email)) {
		throw new LogicError('EmailTaken');
	}

	return user.email
		? sendEmailUpdateCode(c, user.id, {
				email,
				step: 'current',
				sentTo: user.email
			})
		: sendEmailUpdateCode(c, user.id, { email, step: 'new', sentTo: email });
};

export const resendEmailUpdateCode = async (c: Context<AppEnv>) => {
	const { id } = await getRequiredUser(c);

	return sendEmailUpdateCode(c, id, await getPendingEmailUpdate(c, id));
};

export const confirmEmailUpdate = async (c: Context<AppEnv>, code: string) => {
	const user = await getRequiredUser(c);
	const pending = await getPendingEmailUpdate(c, user.id);

	if (Date.now() > pending.expiresAt) {
		throw new LogicError('CodeExpired');
	}

	const attempts = await c.var.redis.incr(emailUpdateAttemptsKey(user.id));
	await c.var.redis.expire(
		emailUpdateAttemptsKey(user.id),
		EMAIL_UPDATE_TTL_SEC
	);

	if (attempts > MAX_EMAIL_UPDATE_ATTEMPTS) {
		await c.var.redis.del(emailUpdateKey(user.id));
		throw new LogicError('EmailUpdateNotFound');
	}

	if (!timingSafeEqualString(pending.code, code)) {
		if (attempts === MAX_EMAIL_UPDATE_ATTEMPTS) {
			await c.var.redis.del(emailUpdateKey(user.id));
			throw new LogicError('EmailUpdateNotFound');
		}

		const left = MAX_EMAIL_UPDATE_ATTEMPTS - attempts;
		throw new HTTPException(400, {
			message: `Wrong code. ${left} ${left === 1 ? 'try' : 'tries'} left.`
		});
	}

	if (pending.step === 'current') {
		return sendEmailUpdateCode(c, user.id, {
			email: pending.email,
			step: 'new',
			sentTo: pending.email
		});
	}

	await c.var.redis.del(emailUpdateKey(user.id));

	try {
		await UserData.updateUser(
			c.var.prisma,
			user.id,
			{ email: pending.email },
			Shapes.currentUser
		);
	} catch (error) {
		if (
			error instanceof Prisma.PrismaClientKnownRequestError &&
			error.code === 'P2002'
		) {
			throw new LogicError('EmailTaken');
		}

		throw error;
	}

	await revokeUserSessions(c, user.id, c.var.auth?.sessionId);

	if (user.email) {
		void c.var.services.email.sendMail({
			emailType: EmailType.EmailUpdated,
			email: user.email
		});
	}

	return { step: 'done' as const };
};

const getRequiredUser = async (c: Context<AppEnv>) => {
	const auth = requireUser(c);

	const user = await UserData.getUserById(
		c.var.prisma,
		auth.id,
		Shapes.currentUser
	);

	if (!user) {
		throw new LogicError('UserNotFound');
	}

	return user;
};

const getPendingEmailUpdate = async (
	c: Context<AppEnv>,
	userId: string
): Promise<PendingEmailUpdate> => {
	const pending = await c.var.redis.get(emailUpdateKey(userId));

	if (!pending) {
		throw new LogicError('EmailUpdateNotFound');
	}

	return JSON.parse(pending);
};

const sendEmailUpdateCode = async (
	c: Context<AppEnv>,
	userId: string,
	{ email, step, sentTo }: Pick<PendingEmailUpdate, 'email' | 'step' | 'sentTo'>
) => {
	const code = generateCode();
	const sent = await c.var.services.email.sendMail({
		emailType: EmailType.UpdateEmailCode,
		email: sentTo,
		code
	});

	if (!sent) {
		throw new LogicError('EmailNotSent');
	}

	const pending: PendingEmailUpdate = {
		email,
		step,
		sentTo,
		code,
		expiresAt: Date.now() + EMAIL_UPDATE_CODE_TTL_MS
	};

	await c.var.redis.set(emailUpdateKey(userId), JSON.stringify(pending));
	await c.var.redis.expire(emailUpdateKey(userId), EMAIL_UPDATE_TTL_SEC);
	await c.var.redis.del(emailUpdateAttemptsKey(userId));

	if (env.NODE_ENV !== 'production') {
		c.var.logger.info(
			{ email: sentTo, devOtp: code },
			'update_email.dev_verification_code'
		);
	}

	return { step };
};

const GUEST_RETENTION_DAYS = 60;

// Deleting a guest cascades to their carts, sessions and follows.
export const pruneAnonymousUsers = async (c: Context<AppEnv>) => {
	const before = new Date(Date.now() - GUEST_RETENTION_DAYS * 24 * 60 * 60_000);
	let deleted = 0;

	for (let i = 0; i < 100; i++) {
		const guests = await c.var.prisma.user.findMany({
			where: {
				isAnonymous: true,
				createdAt: { lt: before },
				sessions: { none: { lastActiveAt: { gte: before } } },
				orders: { none: {} },
				ledgerAccounts: { none: {} }
			},
			take: 1_000,
			select: { id: true }
		});

		if (guests.length === 0) break;

		const { count } = await c.var.prisma.user.deleteMany({
			where: { id: { in: guests.map(({ id }) => id) } }
		});
		deleted += count;

		if (guests.length < 1_000) break;
	}

	c.var.logger.info({ deleted }, 'users.anonymous_pruned');
};
