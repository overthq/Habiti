import { beforeEach, describe, expect, test } from 'bun:test';
import { randomUUID } from 'crypto';

import prisma from '../config/prisma';
import { UPDATE_EMAIL_KEY_PREFIX } from '../core/logic/users';
import * as SessionData from '../core/data/sessions';
import { handleChargeSuccess } from '../core/logic/payments';
import { AccessTokenRole } from '../core/logic/auth';
import { EmailType } from '../services/email';
import { scenarios } from '../test/factories';
import { createTestApp } from '../test/helpers';

const { send, redis, services } = createTestApp({ prisma });
const { sendMail } = services.email;

const newEmail = () => `new-${randomUUID()}@e2e.habiti.test`;

const codeFor = (email: string) =>
	sendMail.mock.calls.filter(([mail]) => mail.email === email).pop()?.[0].code;

const createClient = async (isAnonymous = false) => {
	const { shopper } = await scenarios.shopperWithCart(prisma);
	const session = await SessionData.createSession(prisma, {
		userId: shopper.id
	});
	const as = {
		userId: shopper.id,
		email: shopper.email,
		sessionId: session.id,
		isAnonymous
	};

	const post = (path: string, body?: unknown) =>
		send('POST', `/users/current/update-email${path}`, { as, body });

	return {
		shopper,
		session,
		current: shopper.email!,
		start: (email: string) => post('', { email }),
		confirm: (code: string | undefined) => post('/confirm', { code }),
		resend: () => post('/resend'),
		email: async () =>
			(await prisma.user.findUniqueOrThrow({ where: { id: shopper.id } })).email
	};
};

beforeEach(() => {
	sendMail.mockClear();
	sendMail.mockImplementation(async () => true);
});

describe('updating an email', () => {
	test('confirms the current address, then the new one', async () => {
		const client = await createClient();
		const other = await SessionData.createSession(prisma, {
			userId: client.shopper.id
		});
		const email = newEmail();

		expect((await client.start(email)).body).toEqual({ step: 'current' });
		expect(codeFor(email)).toBeUndefined();

		const first = await client.confirm(codeFor(client.current));
		expect(first.body).toEqual({ step: 'new' });
		expect(await client.email()).toBe(client.current);

		const second = await client.confirm(codeFor(email));
		expect(second.body).toEqual({ step: 'done' });
		expect(await client.email()).toBe(email);

		const sessions = await SessionData.getUserSessions(
			prisma,
			client.shopper.id
		);
		expect(sessions.map(s => s.id)).toEqual([client.session.id]);
		expect(await SessionData.isSessionDenied(redis, other.id)).toBe(true);
		expect(sendMail).toHaveBeenLastCalledWith({
			emailType: EmailType.EmailUpdated,
			email: client.current
		});
	});

	test("the current address's code does not confirm the new one", async () => {
		const client = await createClient();
		await client.start(newEmail());
		const code = codeFor(client.current);

		await client.confirm(code);

		expect((await client.confirm(code)).status).toBe(400);
		expect(await client.email()).toBe(client.current);
	});

	test('an account without an email only confirms the new one', async () => {
		const client = await createClient();
		await prisma.user.update({
			where: { id: client.shopper.id },
			data: { email: null }
		});
		const email = newEmail();

		expect((await client.start(email)).body).toEqual({ step: 'new' });
		expect((await client.confirm(codeFor(email))).body.step).toBe('done');
		expect(await client.email()).toBe(email);
	});

	test('five wrong codes cancel the update', async () => {
		const client = await createClient();
		await client.start(newEmail());
		const code = codeFor(client.current);

		const statuses = [];
		for (let i = 0; i < 5; i++) {
			statuses.push((await client.confirm('wrong!')).status);
		}

		expect(statuses).toEqual([400, 400, 400, 400, 410]);
		expect((await client.confirm(code)).status).toBe(410);
	});

	test('an expired code can be replaced', async () => {
		const client = await createClient();
		await client.start(newEmail());
		const key = `${UPDATE_EMAIL_KEY_PREFIX}${client.shopper.id}`;
		const pending = JSON.parse((await redis.get(key))!);
		await redis.set(key, JSON.stringify({ ...pending, expiresAt: 0 }));

		const expired = await client.confirm(codeFor(client.current));
		expect(expired.status).toBe(400);

		expect((await client.resend()).body).toEqual({ step: 'current' });
		const replaced = await client.confirm(codeFor(client.current));
		expect(replaced.body).toEqual({ step: 'new' });
	});

	test('a taken address is refused at the start and at the end', async () => {
		const client = await createClient();
		const { current: taken } = await createClient();
		expect((await client.start(taken)).status).toBe(409);

		const email = newEmail();
		await client.start(email);
		await client.confirm(codeFor(client.current));
		const code = codeFor(email);
		await prisma.user.create({ data: { name: 'Quicker', email } });

		expect((await client.confirm(code)).status).toBe(409);
		expect(await client.email()).toBe(client.current);
	});

	test('a code that cannot be sent leaves the step unchanged', async () => {
		const client = await createClient();
		sendMail.mockImplementation(async () => false);
		expect((await client.start(newEmail())).status).toBe(502);
		expect((await client.confirm('123456')).status).toBe(410);

		sendMail.mockImplementation(async () => true);
		await client.start(newEmail());
		const code = codeFor(client.current);

		sendMail.mockImplementation(async () => false);
		expect((await client.confirm(code)).status).toBe(502);

		sendMail.mockImplementation(async () => true);
		expect((await client.confirm(code)).body).toEqual({ step: 'new' });
	});

	test('guests are refused', async () => {
		const client = await createClient(true);

		expect((await client.start(newEmail())).status).toBe(403);
		expect((await client.confirm('123456')).status).toBe(403);
		expect((await client.resend()).status).toBe(403);
	});

	test('an admin changing an email signs the user out', async () => {
		const client = await createClient();
		const put = (body: unknown) =>
			send('PUT', `/admin/users/${client.shopper.id}`, {
				as: { role: AccessTokenRole.Admin },
				body
			});
		const openSessions = () =>
			SessionData.getUserSessions(prisma, client.shopper.id);

		await put({ name: 'Ada', email: client.current });
		expect(await openSessions()).toHaveLength(1);

		await put({ email: newEmail() });
		expect(await openSessions()).toHaveLength(0);
	});
});

describe('saving a card', () => {
	test('follows the buyer, not the email that was charged', async () => {
		const { shopper, orders } = await scenarios.storeWithOrders(prisma);
		const charged = shopper.email!;
		await prisma.user.update({
			where: { id: shopper.id },
			data: { email: newEmail() }
		});
		await prisma.user.create({
			data: { name: 'Stranger', email: charged }
		});

		await handleChargeSuccess(
			{
				var: { prisma, logger: { warn() {}, info() {}, error() {} } }
			} as never,
			{
				orderId: orders.pending.id,
				amount: 1,
				reason: undefined,
				card: {
					email: charged,
					signature: randomUUID(),
					authorizationCode: 'AUTH_x',
					bin: '408408',
					last4: '4081',
					expMonth: '12',
					expYear: '2030',
					bank: 'Test Bank',
					cardType: 'visa',
					countryCode: 'NG'
				}
			}
		);

		const owners = await prisma.card.findMany({ where: { email: charged } });
		expect(owners.map(card => card.userId)).toEqual([shopper.id]);
	});
});
