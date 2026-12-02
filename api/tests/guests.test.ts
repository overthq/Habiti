import { describe, expect, test } from 'bun:test';
import { randomUUID } from 'crypto';

import prisma from '../src/config/prisma';
import { getEmailCacheKey } from '../src/core/logic/auth';
import { signInWithApple } from '../src/core/logic/users';
import { getFeaturedProducts } from '../src/core/data/products';
import { scenarios } from '../src/test/factories';
import { createTestApp, signAccessToken } from '../src/test/helpers';

const { redis, services, ...testApp } = createTestApp({ prisma });
const { queueNotification } = services.notifications;

// A fresh address each time, so the guest rate limit never applies.
const send = (
	method: string,
	path: string,
	body?: unknown,
	accessToken?: string
) =>
	testApp.send(method, path, {
		body,
		headers: { 'x-forwarded-for': randomUUID() },
		...(accessToken && { as: accessToken })
	});

const startGuest = async (): Promise<{ accessToken: string; userId: string }> =>
	(await send('POST', '/auth/anonymous')).body;

const signIn = async (email: string, accessToken?: string) => {
	await redis.set(getEmailCacheKey(email), '123456');

	const res = await send(
		'POST',
		'/auth/verify-code',
		{ email, code: '123456' },
		accessToken
	);

	return res.body as { accessToken: string; userId: string };
};

const followerCount = async (storeId: string) =>
	(await send('GET', `/stores/${storeId}`)).body.store.followerCount;

describe('guests', () => {
	test('cannot do what needs a full account', async () => {
		const { products } = await scenarios.storeWithProducts(prisma);
		const { accessToken } = await startGuest();
		const address = {
			name: 'Home',
			line1: '4 Bourdillon Road',
			city: 'Ikoyi',
			state: 'Lagos',
			country: 'Nigeria'
		};

		const attempts: [string, string, unknown?][] = [
			['PUT', '/users/current', { name: 'Mallory' }],
			['DELETE', '/users/current'],
			['POST', '/users/current/cards/authorize', { orderId: 'any' }],
			['POST', '/users/current/delivery-addresses', address],
			['PUT', '/users/current/delivery-addresses/any', address],
			['POST', '/stores', { name: 'Guest store', description: 'x' }],
			['POST', `/products/${products[0].id}/reviews`, { rating: 1 }],
			['POST', '/uploads/images']
		];

		for (const [method, path, body] of attempts) {
			const { status } = await send(method, path, body, accessToken);
			expect(`${method} ${path} ${status}`).toBe(`${method} ${path} 403`);
		}
	});

	test('follow privately until they sign in', async () => {
		const { store, merchant } = await scenarios.merchant(prisma);
		const { shopper } = await scenarios.shopperWithCart(prisma);
		await prisma.userPushToken.create({
			data: { userId: merchant.id, token: randomUUID(), type: 'Merchant' }
		});
		const guest = await startGuest();

		const follow = await send(
			'POST',
			`/stores/${store.id}/follow`,
			{},
			guest.accessToken
		);

		expect(follow.status).toBe(200);
		expect(await followerCount(store.id)).toBe(0);
		expect(queueNotification).not.toHaveBeenCalled();
		expect(services.analytics.track).not.toHaveBeenCalledWith(
			expect.objectContaining({ event: 'store_followed' })
		);

		const { accessToken } = await signIn(shopper.email!, guest.accessToken);
		const followed = await send(
			'GET',
			'/users/current/followed-stores',
			undefined,
			accessToken
		);

		expect(followed.body.stores).toHaveLength(1);
		expect(await followerCount(store.id)).toBe(1);
		expect(queueNotification).not.toHaveBeenCalled();
	});

	test('a full account follow counts and notifies', async () => {
		const { store, merchant } = await scenarios.merchant(prisma);
		const { shopper } = await scenarios.shopperWithCart(prisma);
		await prisma.userPushToken.create({
			data: { userId: merchant.id, token: randomUUID(), type: 'Merchant' }
		});
		queueNotification.mockClear();

		const accessToken = await signAccessToken({ userId: shopper.id });
		await send('POST', `/stores/${store.id}/follow`, {}, accessToken);

		expect(await followerCount(store.id)).toBe(1);
		expect(queueNotification).toHaveBeenCalledTimes(1);
	});

	test('do not rank featured products', async () => {
		const { products } = await scenarios.storeWithProducts(prisma);
		const { shopper } = await scenarios.shopperWithCart(prisma);
		const [guestPick, shopperPick] = products;

		for (let i = 0; i < 3; i++) {
			const { accessToken } = await startGuest();
			const body = { productId: guestPick.id };
			await send('POST', '/users/current/watchlist', body, accessToken);
		}
		const accessToken = await signAccessToken({ userId: shopper.id });
		await send(
			'POST',
			'/users/current/watchlist',
			{ productId: shopperPick.id },
			accessToken
		);

		const featured = await getFeaturedProducts(prisma, { take: 10_000 });
		const rank = (id: string) => featured.findIndex(p => p.id === id);

		expect(rank(shopperPick.id)).toBeGreaterThanOrEqual(0);
		expect(rank(shopperPick.id)).toBeLessThan(rank(guestPick.id));
		expect(new Set(featured.map(p => p.id)).size).toBe(featured.length);
	});

	test("lose an account holding someone else's email once its owner signs in", async () => {
		const email = `owner-${randomUUID()}@e2e.habiti.test`;
		const squatter = await startGuest();
		await prisma.user.update({
			where: { id: squatter.userId },
			data: { email }
		});

		const owner = await signIn(email);

		const asSquatter = await send(
			'GET',
			'/users/current',
			undefined,
			squatter.accessToken
		);
		const asOwner = await send(
			'GET',
			'/users/current',
			undefined,
			owner.accessToken
		);

		expect(asSquatter.status).toBe(401);
		expect(asOwner.body.user).toMatchObject({ email, isAnonymous: false });
	});

	test('lose it to the owner signing in with Apple too', async () => {
		const email = `owner-${randomUUID()}@e2e.habiti.test`;
		const squatter = await startGuest();
		await prisma.user.update({
			where: { id: squatter.userId },
			data: { email }
		});

		const user = await signInWithApple(
			{ var: { prisma, redis, services } } as never,
			{ identity: { appleId: randomUUID(), email, emailVerified: true } }
		);
		const asSquatter = await send(
			'GET',
			'/users/current',
			undefined,
			squatter.accessToken
		);

		expect(user).toMatchObject({ id: squatter.userId, isAnonymous: false });
		expect(asSquatter.status).toBe(401);
	});
});

describe('full accounts', () => {
	test('cannot change their email from the profile', async () => {
		const { shopper } = await scenarios.shopperWithCart(prisma);
		const accessToken = await signAccessToken({ userId: shopper.id });

		const { body } = await send(
			'PUT',
			'/users/current',
			{ name: 'Ada', email: 'taken@e2e.habiti.test' },
			accessToken
		);

		expect(body.user).toMatchObject({ name: 'Ada', email: shopper.email });
	});
});
