import { mock } from 'bun:test';
import { createHmac, randomUUID } from 'crypto';
import jwt from 'jsonwebtoken';

import { createApp } from '../src/app';
import { env } from '../src/config/env';
import * as AuthLogic from '../src/core/logic/auth';

import type { RedisClient } from 'bun';
import type Services from '../src/services';

const createFakeRedis = () => {
	const store = new Map<string, string>();
	const expirations = new Map<string, number>();

	const bump = (key: string, by: number) => {
		const next = Number(store.get(key) ?? 0) + by;
		store.set(key, String(next));

		return next;
	};

	return {
		get: mock(async (key: string) => store.get(key) ?? null),
		set: mock(async (key: string, value: string) => {
			store.set(key, String(value));

			return 'OK' as const;
		}),
		del: mock(async (key: string) => (store.delete(key) ? 1 : 0)),
		expire: mock(async (key: string, seconds: number) => {
			expirations.set(key, seconds);

			return 1;
		}),
		ttl: mock(async (key: string) => expirations.get(key) ?? -1),
		incr: mock(async (key: string) => bump(key, 1)),
		decr: mock(async (key: string) => bump(key, -1)),
		ping: mock(async () => 'PONG' as const),
		close: mock(() => {})
	} as unknown as RedisClient;
};

const createFakeServices = () => ({
	notifications: {
		queueNotification: mock(
			async (
				_: Parameters<Services['notifications']['queueNotification']>[0]
			) => {}
		),
		flush: mock(async () => {})
	} satisfies Partial<Services['notifications']>,
	email: {
		sendMail: mock(
			async (_: Parameters<Services['email']['sendMail']>[0]) => true
		)
	} satisfies Partial<Services['email']>,
	analytics: {
		track: mock((_: Parameters<Services['analytics']['track']>[0]) => {}),
		identify: mock(() => {}),
		flush: mock(async () => {}),
		shutdown: mock(async () => {})
	} satisfies Partial<Services['analytics']>
});

interface SendOptions {
	/** Claims to sign a token from, or a token. Signed out when left out. */
	as?: AccessTokenOverrides | string;
	body?: unknown;
	headers?: Record<string, string>;
}

export const createTestApp = () => {
	const redis = createFakeRedis();
	const services = createFakeServices();

	const app = createApp({
		redis,
		services: services as unknown as Services
	});

	const send = async (
		method: string,
		path: string,
		{ as, body, headers }: SendOptions = {}
	) => {
		const token = typeof as === 'object' ? await signAccessToken(as) : as;

		const res = await app.request(path, {
			method,
			headers: {
				...(token && { authorization: `Bearer ${token}` }),
				...(body !== undefined && { 'content-type': 'application/json' }),
				...headers
			},
			...(body !== undefined && { body: JSON.stringify(body) })
		});

		return {
			status: res.status,
			body: (await res.json().catch(() => null)) as any
		};
	};

	const deliverWebhook = (event: string, data: Record<string, unknown>) => {
		const body = { event, data };

		return send('POST', '/webhooks/paystack', {
			body,
			headers: {
				'x-paystack-signature': createHmac('sha512', env.PAYSTACK_SECRET_KEY)
					.update(JSON.stringify(body))
					.digest('hex')
			}
		});
	};

	return { app, send, deliverWebhook, redis, services };
};

/** Retries until `check` stops throwing, for work that outlives its request. */
export const eventually = async <T>(check: () => Promise<T>): Promise<T> => {
	for (let attempt = 0; attempt < 100; attempt++) {
		try {
			return await check();
		} catch {
			await Bun.sleep(10);
		}
	}

	return check();
};

type AccessTokenOverrides = {
	userId?: string;
	name?: string;
	email?: string | null;
	sessionId?: string;
	role?: AuthLogic.AccessTokenRole;
	storeId?: string;
	isAnonymous?: boolean;
};

export const signAccessToken = ({
	userId = randomUUID(),
	name = 'Test User',
	email = 'test@example.com',
	sessionId,
	role,
	storeId,
	isAnonymous
}: AccessTokenOverrides = {}) =>
	AuthLogic.generateAccessToken({
		owner: { id: userId, name, email, isAnonymous },
		role,
		sessionId,
		storeId
	});

export const signRawToken = (
	claims: Record<string, unknown>,
	expiresIn: jwt.SignOptions['expiresIn'] = '10m'
) => jwt.sign(claims, env.JWT_SECRET, { algorithm: 'HS256', expiresIn });

export const authedRequest = (
	path: string,
	token: string,
	init: RequestInit = {}
) =>
	new Request(`http://test.local${path}`, {
		...init,
		headers: {
			authorization: `Bearer ${token}`,
			...(init.body ? { 'content-type': 'application/json' } : {}),
			...init.headers
		}
	});
