import { describe, expect, test } from 'bun:test';
import { randomUUID } from 'crypto';
import jwt from 'jsonwebtoken';

import { env } from '../src/config/env';
import prisma from '../src/config/prisma';
import { denySession, isSessionDenied } from '../src/core/data/sessions';
import { adminLogin } from '../src/core/logic/admin';
import { scenarios } from '../src/test/factories';
import { createTestApp, signRawToken } from './harness';

const { app, send, redis } = createTestApp();

// A fresh address each time, so the rate limits never apply.
const post = (path: string, body?: unknown) =>
	send('POST', path, { body, headers: { 'x-forwarded-for': randomUUID() } });

const startGuest = async () =>
	(await post('/auth/anonymous')).body as {
		userId: string;
		accessToken: string;
		refreshToken: string;
	};

const refresh = (refreshToken: string) =>
	post('/auth/refresh', { refreshToken });

const sessionOf = (userId: string) =>
	prisma.session.findFirstOrThrow({
		where: { userId },
		include: { refreshTokens: { orderBy: { createdAt: 'asc' } } }
	});

const whoAmI = (accessToken: string) =>
	send('GET', '/users/current', { as: accessToken });

describe('starting as a guest', () => {
	test('creates a guest whose tokens work', async () => {
		const { userId, accessToken } = await startGuest();

		expect((await whoAmI(accessToken)).body.user).toMatchObject({
			id: userId,
			name: 'Guest',
			isAnonymous: true
		});
		expect(jwt.verify(accessToken, env.JWT_SECRET)).toMatchObject({
			id: userId,
			role: 'user',
			typ: 'access',
			anonymous: true,
			sessionId: (await sessionOf(userId)).id
		});
	});

	test('stores the refresh token hashed', async () => {
		const { userId, refreshToken } = await startGuest();
		const [stored] = (await sessionOf(userId)).refreshTokens;

		expect(stored!.hashedToken).toMatch(/^[a-f0-9]{64}$/);
		expect(stored!.hashedToken).not.toBe(refreshToken);
	});

	test('sets the cookie and records where the session came from', async () => {
		const ipAddress = `${randomUUID()}, 10.0.0.1`;
		const res = await app.request('/auth/anonymous', {
			method: 'POST',
			headers: {
				'user-agent': 'Habiti/1.0 (iPhone)',
				'x-forwarded-for': ipAddress
			}
		});
		const { userId } = (await res.json()) as { userId: string };
		const cookie = res.headers.get('set-cookie');

		expect(cookie).toContain('refreshToken=');
		expect(cookie).toContain('HttpOnly');
		expect(cookie).toContain('SameSite=Strict');
		expect(await sessionOf(userId)).toMatchObject({
			userAgent: 'Habiti/1.0 (iPhone)',
			ipAddress
		});
	});

	test('is limited to 20 a minute from one address', async () => {
		const from = async (address: string) =>
			(
				await send('POST', '/auth/anonymous', {
					headers: { 'x-forwarded-for': address }
				})
			).status;
		const address = randomUUID();

		for (let i = 0; i < 20; i++) expect(await from(address)).toBe(201);

		expect(await from(address)).toBe(429);
		expect(await from(randomUUID())).toBe(201);
	});
});

describe('refreshing a token', () => {
	test('replaces it under the same session', async () => {
		const { userId, refreshToken } = await startGuest();

		const { status, body } = await refresh(refreshToken);
		const session = await sessionOf(userId);

		expect(status).toBe(200);
		expect(body.refreshToken).not.toBe(refreshToken);
		expect((await whoAmI(body.accessToken)).status).toBe(200);
		expect(session.refreshTokens.map(({ revoked }) => revoked)).toEqual([
			true,
			false
		]);
	});

	test('is refused after signing out', async () => {
		const { refreshToken, accessToken } = await startGuest();
		const rotated = (await refresh(refreshToken)).body.refreshToken;

		await post('/auth/logout', { refreshToken: rotated });

		expect((await whoAmI(accessToken)).status).toBe(401);
		expect(await refresh(rotated)).toEqual({
			status: 401,
			body: { message: 'Token reused' }
		});
		// Even within the grace period of a lost response.
		expect((await refresh(refreshToken)).status).toBe(401);
	});

	test('is refused once its session is revoked, without using the token up', async () => {
		const { userId, refreshToken } = await startGuest();
		const { id } = await sessionOf(userId);
		await prisma.session.update({ where: { id }, data: { revoked: true } });

		expect((await refresh(refreshToken)).body.message).toBe('Token reused');
		expect((await sessionOf(userId)).refreshTokens).toMatchObject([
			{ revoked: false }
		]);
	});

	test.each([
		[{ expiresAt: new Date(0) }, 'Token expired'],
		[{ hashedToken: 'a'.repeat(64) }, 'Invalid token']
	])('is refused when it is stored with %o', async (data, message) => {
		const { userId, refreshToken } = await startGuest();
		await prisma.refreshToken.updateMany({ where: { userId }, data });

		expect(await refresh(refreshToken)).toEqual({
			status: 401,
			body: { message }
		});
	});

	test('is refused for a token that is unknown or malformed', async () => {
		const { userId, refreshToken } = await startGuest();
		await prisma.refreshToken.deleteMany({ where: { userId } });

		for (const token of [refreshToken, 'not-a-jwt']) {
			expect((await refresh(token)).body.message).toBe('Invalid token');
		}
	});

	test('reusing an old one revokes the session and every token under it', async () => {
		const { userId, refreshToken: stolen } = await startGuest();
		const { refreshToken: current } = (await refresh(stolen)).body;
		await prisma.$executeRaw`
			UPDATE "RefreshToken" SET "updatedAt" = now() - interval '1 hour'
			WHERE "userId" = ${userId} AND "revoked"
		`;

		expect((await refresh(stolen)).status).toBe(401);

		const session = await sessionOf(userId);
		expect(session.revoked).toBe(true);
		expect(session.refreshTokens.every(token => token.revoked)).toBe(true);
		expect(await isSessionDenied(redis, session.id)).toBe(true);
		expect((await refresh(current)).status).toBe(401);
	});

	test('is allowed again right after rotation, for a response that was lost', async () => {
		const { userId, refreshToken } = await startGuest();

		await refresh(refreshToken);
		const [rotated] = (await sessionOf(userId)).refreshTokens;
		const retry = await refresh(refreshToken);

		expect(retry.status).toBe(200);
		const session = await sessionOf(userId);
		expect(session.revoked).toBe(false);
		// The retry must not extend the grace period.
		expect(session.refreshTokens[0]!.updatedAt).toEqual(rotated!.updatedAt);
	});

	test('reusing an admin one revokes the admin session', async () => {
		const credentials = await scenarios.admin(prisma);
		const { adminId, refreshToken: stolen } = await adminLogin(
			{ var: { prisma, redis } } as never,
			credentials
		);
		const rotate = (token: string) =>
			app.request('/admin/refresh', {
				method: 'POST',
				headers: { cookie: `adminRefreshToken=${token}` }
			});
		const rotated = await rotate(stolen);
		const current = /adminRefreshToken=([^;]+)/.exec(
			rotated.headers.get('set-cookie')!
		)![1]!;

		expect((await rotate(stolen)).status).toBe(401);
		expect(
			await prisma.adminSession.findFirstOrThrow({ where: { adminId } })
		).toMatchObject({ revoked: true });
		expect((await rotate(current)).status).toBe(401);
	});
});

describe('an access token', () => {
	test('stops working when its session is denied, and only then', async () => {
		const guest = await startGuest();
		const other = await startGuest();
		const { id } = await sessionOf(guest.userId);

		await denySession(redis, id);

		expect(await whoAmI(guest.accessToken)).toEqual({
			status: 401,
			body: { message: 'Session revoked' }
		});
		expect((await whoAmI(other.accessToken)).status).toBe(200);
		// Outlives the 10 minutes an access token is good for.
		expect(await redis.ttl(`auth:session:revoked:${id}`)).toBe(11 * 60);
	});

	test('without a session still works', async () => {
		const { userId } = await startGuest();

		expect(
			(await send('GET', '/users/current', { as: { userId } })).status
		).toBe(200);
	});

	test('for an account that no longer exists finds no user', async () => {
		expect(
			await send('GET', '/users/current', { as: { userId: randomUUID() } })
		).toEqual({ status: 404, body: { message: 'User not found' } });
	});

	test.each(['user', 'admin'])('cannot be a %s refresh token', async role => {
		const { userId, refreshToken } = await startGuest();
		const token =
			role === 'user'
				? refreshToken
				: signRawToken({
						id: randomUUID(),
						adminId: userId,
						sessionId: randomUUID(),
						role,
						typ: 'refresh'
					});

		expect((await whoAmI(token)).status).toBe(401);
		expect((await send('GET', '/admin/overview', { as: token })).status).toBe(
			401
		);
	});

	test('is required', async () => {
		expect((await send('GET', '/users/current')).status).toBe(401);
	});
});
