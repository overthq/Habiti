import { describe, expect, test } from 'bun:test';

import prisma from '../src/config/prisma';
import { isSessionDenied } from '../src/core/data/sessions';
import { scenarios } from '../src/test/factories';
import { createTestApp } from '../src/test/helpers';
import { adminLogin } from '../src/core/logic/admin';

const { app, send, redis } = createTestApp({ prisma });

const refresh = (refreshToken: string) =>
	send('POST', '/auth/refresh', { body: { refreshToken } });

const startGuest = async () =>
	(await send('POST', '/auth/anonymous')).body as {
		userId: string;
		refreshToken: string;
	};

describe('reusing a rotated refresh token', () => {
	test('revokes the session and every token under it', async () => {
		const { userId, refreshToken: stolen } = await startGuest();
		const { refreshToken: current } = (await refresh(stolen)).body;
		await prisma.$executeRaw`
			UPDATE "RefreshToken" SET "updatedAt" = now() - interval '1 hour'
			WHERE "userId" = ${userId} AND "revoked"
		`;

		expect((await refresh(stolen)).status).toBe(401);

		const session = await prisma.session.findFirstOrThrow({
			where: { userId },
			include: { refreshTokens: true }
		});
		expect(session.revoked).toBe(true);
		expect(session.refreshTokens.every(token => token.revoked)).toBe(true);
		expect(await isSessionDenied(redis, session.id)).toBe(true);
		expect((await refresh(current)).status).toBe(401);
	});

	test('is allowed right after rotation, for a response that was lost', async () => {
		const { userId, refreshToken } = await startGuest();

		expect((await refresh(refreshToken)).status).toBe(200);
		expect((await refresh(refreshToken)).status).toBe(200);
		expect(
			await prisma.session.findFirstOrThrow({ where: { userId } })
		).toMatchObject({ revoked: false });
	});

	test('revokes an admin session too', async () => {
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
