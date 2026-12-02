import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { randomInt, randomUUID } from 'crypto';

import prisma from '../src/config/prisma';
import {
	adminUpdatePayoutTransaction,
	markTransferFailed,
	markTransferSuccessful
} from '../src/core/data/transactions';
import { AccessTokenRole } from '../src/core/logic/auth';
import * as Paystack from '../src/lib/paystack';
import { scenarios } from '../src/test/factories';
import { createTestApp, eventually } from './harness';

const { send, deliverWebhook, services } = createTestApp();

const transfer = spyOn(Paystack, 'transfer');
const resolveAccountNumber = spyOn(Paystack, 'resolveAccountNumber');
const createTransferRecipient = spyOn(Paystack, 'createTransferRecipient');

afterEach(() => {
	mock.clearAllMocks();
});

const admin = { role: AccessTokenRole.Admin };

type Seller = { merchant: { id: string }; store: { id: string } };

const as = ({ merchant, store }: Seller) => ({
	userId: merchant.id,
	storeId: store.id
});

const requestPayout = (seller: Seller, amount: number) =>
	send('POST', '/stores/current/payouts', {
		as: as(seller),
		body: { amount }
	});

const balance = async (seller: Seller) =>
	(await send('GET', '/stores/current/balance', { as: as(seller) })).body
		.balance;

const payouts = (seller: Seller) =>
	prisma.payout.findMany({ where: { storeId: seller.store.id } });

// The scenario's store has ₦100,000 and a payout account.
const storeWithPayout = async () => {
	const seller = await scenarios.storeWithBalance(prisma);
	const { body } = await requestPayout(seller, 4_000_000);
	const [payout] = await payouts(seller);

	return {
		seller,
		payoutId: payout!.id,
		transactionId: body.transaction.id as string
	};
};

describe('requesting a payout', () => {
	test('sets the money aside and sends it to the payout account', async () => {
		const seller = await scenarios.storeWithBalance(prisma);

		const { status, body } = await requestPayout(seller, 4_000_000);

		expect(status).toBe(201);
		expect(body.transaction).toMatchObject({
			type: 'Payout',
			status: 'Processing',
			amount: 4_000_000,
			balanceAfter: 6_000_000
		});
		expect(await balance(seller)).toEqual({
			realizedRevenue: 10_000_000,
			unrealizedRevenue: 0,
			paidOut: 0,
			pendingPayouts: 4_000_000,
			available: 6_000_000
		});
		expect(transfer).toHaveBeenCalledWith(
			expect.objectContaining({
				amount: '4000000',
				recipient: seller.payoutAccount.recipientRef,
				reference: (await payouts(seller))[0]!.id
			})
		);
	});

	test('cannot spend what an unsettled payout already has', async () => {
		const seller = await scenarios.storeWithBalance(prisma);
		await requestPayout(seller, 7_000_000);

		const partial = await requestPayout(seller, 4_000_000);
		const rest = await requestPayout(seller, 3_000_000);
		const nothingLeft = await requestPayout(seller, 1);

		expect(partial).toEqual({
			status: 400,
			body: { message: 'Insufficient funds' }
		});
		expect(rest.status).toBe(201);
		expect(nothingLeft.status).toBe(400);
		expect(await payouts(seller)).toHaveLength(2);
		expect(transfer).toHaveBeenCalledTimes(2);
	});

	test('two requests at once cannot both take the same money', async () => {
		const seller = await scenarios.storeWithBalance(prisma);

		const results = await Promise.all([
			requestPayout(seller, 6_000_000),
			requestPayout(seller, 6_000_000)
		]);

		expect(results.map(({ status }) => status).sort()).toEqual([201, 400]);
		expect((await balance(seller)).available).toBe(4_000_000);
		expect(transfer).toHaveBeenCalledTimes(1);
	});

	test('needs a payout account', async () => {
		const seller = await scenarios.merchant(prisma);

		expect(await requestPayout(seller, 1)).toEqual({
			status: 400,
			body: { message: 'No account details provided' }
		});
	});

	test('returns the money when Paystack rejects the transfer', async () => {
		const seller = await scenarios.storeWithBalance(prisma);
		transfer.mockRejectedValueOnce(
			Object.assign(new Error('Request failed with status code 400'), {
				response: {
					status: 400,
					data: { status: false, message: 'Invalid amount' }
				}
			})
		);

		expect((await requestPayout(seller, 4_000_000)).status).toBe(500);
		expect(await balance(seller)).toMatchObject({
			pendingPayouts: 0,
			available: 10_000_000
		});
		expect(await payouts(seller)).toMatchObject([{ status: 'Failed' }]);
	});

	const httpError = (status: number, data?: unknown) =>
		Object.assign(new Error(`Request failed with status code ${status}`), {
			response: { status, data }
		});

	test.each([
		[
			'a dropped connection',
			Object.assign(new Error(), { code: 'ECONNRESET' })
		],
		['a timeout', Object.assign(new Error(), { code: 'ECONNABORTED' })],
		['a 502', httpError(502, '<html>')],
		[
			'a 500 from Paystack',
			httpError(500, { status: false, message: 'Error' })
		],
		['a 400 that is not from Paystack', httpError(400, '<html>')],
		[
			'a duplicate reference',
			httpError(400, { status: false, code: 'duplicate_reference' })
		]
	])('keeps the money pending after %s', async (_name, error) => {
		const seller = await scenarios.storeWithBalance(prisma);
		transfer.mockRejectedValueOnce(error);

		const { status, body } = await requestPayout(seller, 4_000_000);

		expect(status).toBe(201);
		expect(body.transaction).toMatchObject({ status: 'Processing' });
		expect(await payouts(seller)).toMatchObject([{ status: 'Processing' }]);
		expect(await balance(seller)).toMatchObject({
			pendingPayouts: 4_000_000,
			available: 6_000_000
		});
	});
});

describe('settling a payout', () => {
	test("a settled transfer notifies with the transaction's id, not the payout's", async () => {
		const { seller, payoutId, transactionId } = await storeWithPayout();
		await prisma.userPushToken.create({
			data: {
				userId: seller.merchant.id,
				token: randomUUID(),
				type: 'Merchant'
			}
		});

		await deliverWebhook('transfer.success', {
			id: randomInt(2 ** 40),
			reason: 'Payout',
			reference: payoutId
		});

		await eventually(async () =>
			expect(services.notifications.queueNotification).toHaveBeenCalledWith(
				expect.objectContaining({
					type: 'PAYOUT_CONFIRMED',
					data: { amount: 4_000_000, transactionId }
				})
			)
		);
		expect(transactionId).not.toBe(payoutId);
		expect(await balance(seller)).toMatchObject({
			paidOut: 4_000_000,
			pendingPayouts: 0,
			available: 6_000_000
		});
	});

	test('a failed transfer returns the money', async () => {
		const { seller, payoutId } = await storeWithPayout();

		await deliverWebhook('transfer.failed', {
			id: randomInt(2 ** 40),
			reason: 'Payout',
			reference: payoutId
		});

		await eventually(async () =>
			expect(await payouts(seller)).toMatchObject([{ status: 'Failed' }])
		);
		expect(await balance(seller)).toMatchObject({
			pendingPayouts: 0,
			available: 10_000_000
		});
	});

	test('a transfer reversed after it succeeded returns the money once', async () => {
		const { seller, payoutId } = await storeWithPayout();
		const data = {
			id: randomInt(2 ** 40),
			reason: 'Payout',
			reference: payoutId
		};

		await deliverWebhook('transfer.success', data);
		await eventually(async () =>
			expect(await payouts(seller)).toMatchObject([{ status: 'Settled' }])
		);
		await deliverWebhook('transfer.reversed', data);
		await deliverWebhook('transfer.reversed', data);

		await eventually(async () =>
			expect(await payouts(seller)).toMatchObject([{ status: 'Failed' }])
		);
		expect(await balance(seller)).toMatchObject({
			paidOut: 0,
			pendingPayouts: 0,
			available: 10_000_000
		});
		expect(
			await prisma.webhookEvent.count({
				where: { externalId: String(data.id) }
			})
		).toBe(2);
	});

	describe('when checked with Paystack', () => {
		const verifyTransfer = spyOn(Paystack, 'verifyTransfer');

		const checkAs = async (transferStatus: string) => {
			const { seller, payoutId } = await storeWithPayout();
			verifyTransfer.mockResolvedValueOnce({
				status: true,
				message: 'Transfer retrieved',
				data: {
					status: transferStatus,
					reason: 'Payout',
					transfer_code: 'TRF_1'
				}
			} as never);

			await send('POST', '/payments/verify-transfer', {
				body: { transferId: payoutId }
			});

			return (await payouts(seller))[0]!.status;
		};

		test.each(['failed', 'reversed', 'abandoned', 'rejected', 'blocked'])(
			'a %s transfer fails it',
			async transferStatus => {
				expect(await checkAs(transferStatus)).toBe('Failed');
			}
		);

		test.each(['pending', 'otp', 'received'])(
			'a %s transfer leaves it in progress',
			async transferStatus => {
				expect(await checkAs(transferStatus)).toBe('Processing');
			}
		);

		test('a successful transfer settles it', async () => {
			expect(await checkAs('success')).toBe('Settled');
		});
	});

	test.each(['transaction', 'payout'])(
		'an admin settles one by its %s id',
		async kind => {
			const { seller, payoutId, transactionId } = await storeWithPayout();
			const id = kind === 'payout' ? payoutId : transactionId;

			const { status } = await send('PATCH', `/admin/transactions/${id}`, {
				as: admin,
				body: { status: 'Success' }
			});

			expect(status).toBe(200);
			expect(await payouts(seller)).toMatchObject([{ status: 'Settled' }]);
			expect(
				await prisma.transaction.findUnique({ where: { id: transactionId } })
			).toMatchObject({ status: 'Success' });
			expect(await balance(seller)).toMatchObject({
				paidOut: 4_000_000,
				pendingPayouts: 0
			});
		}
	);

	test('an admin fails one and the money can be withdrawn again', async () => {
		const { seller, transactionId } = await storeWithPayout();

		await send('PATCH', `/admin/transactions/${transactionId}`, {
			as: admin,
			body: { status: 'Failure' }
		});

		expect(await payouts(seller)).toMatchObject([{ status: 'Failed' }]);
		expect(
			await prisma.transaction.findUnique({ where: { id: transactionId } })
		).toMatchObject({ status: 'Failure' });
		expect(await balance(seller)).toMatchObject({
			paidOut: 0,
			pendingPayouts: 0,
			available: 10_000_000
		});
	});

	test('an id that names no payout is refused', async () => {
		expect(
			await adminUpdatePayoutTransaction(prisma, randomUUID(), 'Success').catch(
				error => error.message
			)
		).toContain('Payout not found');
	});

	test('a settled payout cannot be failed', async () => {
		const { seller, payoutId } = await storeWithPayout();
		await markTransferSuccessful(prisma, payoutId);

		expect(
			await markTransferFailed(prisma, payoutId, {
				failureReason: 'Marked failed by admin'
			}).catch(error => error.message)
		).toContain('cannot transition from Settled to Failed');
		expect((await balance(seller)).paidOut).toBe(4_000_000);
	});

	test('failing one twice returns the money once', async () => {
		const { seller, payoutId } = await storeWithPayout();
		const fail = () =>
			markTransferFailed(prisma, payoutId, { failureReason: 'Failed' });

		await fail();
		await fail();

		expect((await balance(seller)).available).toBe(10_000_000);
	});
});

describe('Paystack approving a transfer', () => {
	const approve = async (transfers: { reference: string; amount: number }[]) =>
		(
			await send('POST', '/payments/approve-payment', {
				body: { data: { transfers } }
			})
		).status;

	test('is allowed when every transfer is a payout in progress', async () => {
		const one = await storeWithPayout();
		const two = await storeWithPayout();

		expect(
			await approve([
				{ reference: one.payoutId, amount: 4_000_000 },
				{ reference: two.payoutId, amount: 4_000_000 }
			])
		).toBe(200);
	});

	test('is refused for an unknown, settled or different payout', async () => {
		const { payoutId: reference } = await storeWithPayout();
		const settled = await storeWithPayout();
		await markTransferSuccessful(prisma, settled.payoutId);

		expect(
			await approve([
				{ reference, amount: 4_000_000 },
				{ reference: randomUUID(), amount: 4_000_000 }
			])
		).toBe(400);
		expect(
			await approve([{ reference: settled.payoutId, amount: 4_000_000 }])
		).toBe(400);
		expect(await approve([{ reference, amount: 9_999 }])).toBe(400);
	});
});

describe('payout accounts', () => {
	const details = { bankAccountNumber: '1112223334', bankCode: '044' };

	const add = (seller: Seller, body: Record<string, unknown> = {}) =>
		send('POST', '/stores/current/payout-accounts', {
			as: as(seller),
			body: { ...details, ...body }
		});

	const remove = (seller: Seller, id: string) =>
		send('DELETE', `/stores/current/payout-accounts/${id}`, {
			as: as(seller)
		});

	const accounts = (seller: Seller) =>
		prisma.storePayoutAccount.findMany({
			where: { storeId: seller.store.id },
			orderBy: { createdAt: 'asc' }
		});

	test("the first is the default, and keeps the bank's details rather than those sent", async () => {
		const seller = await scenarios.merchant(prisma);
		resolveAccountNumber.mockResolvedValueOnce({
			status: true,
			data: { account_number: '1112223334', account_name: 'Ada Obi' }
		});

		const { status, body } = await add(seller, {
			bankAccountNumber: '1112223334  '
		});

		expect(status).toBe(201);
		expect(body.payoutAccount).toMatchObject({
			accountNumber: '1112223334',
			accountName: 'Ada Obi',
			bankName: 'Test Bank',
			isDefault: true
		});
		expect(body.payoutAccount.recipientRef).toBeUndefined();
		// Named for the account holder, not for the manager who added it.
		expect(createTransferRecipient).toHaveBeenCalledWith(
			expect.objectContaining({ name: 'Ada Obi' })
		);
	});

	test('one the bank does not confirm is refused', async () => {
		const seller = await scenarios.merchant(prisma);
		resolveAccountNumber.mockResolvedValueOnce({ status: false, data: null });

		expect((await add(seller)).status).toBe(400);
		expect(createTransferRecipient).not.toHaveBeenCalled();

		createTransferRecipient.mockResolvedValueOnce({ status: false } as never);

		expect((await add(seller)).status).toBe(400);
		expect(await accounts(seller)).toHaveLength(0);
	});

	test('adding the same one again changes nothing', async () => {
		const seller = await scenarios.merchant(prisma);
		const first = await add(seller);
		const again = await add(seller);

		expect(again.body.payoutAccount.id).toBe(first.body.payoutAccount.id);
		expect(createTransferRecipient).toHaveBeenCalledTimes(1);
		expect(await accounts(seller)).toHaveLength(1);
	});

	test('a second is refused before Paystack hears of it', async () => {
		const seller = await scenarios.storeWithBalance(prisma);

		expect((await add(seller)).status).toBe(409);
		expect(createTransferRecipient).not.toHaveBeenCalled();
		expect(await accounts(seller)).toHaveLength(1);
	});

	test('replacing one detaches it instead of deleting it', async () => {
		const seller = await scenarios.storeWithBalance(prisma);

		const { status } = await add(seller, { replaceExisting: true });

		expect(status).toBe(201);
		expect(await accounts(seller)).toMatchObject([
			{ id: seller.payoutAccount.id, status: 'Inactive', isDefault: false },
			{ accountNumber: '1112223334', status: 'Active', isDefault: true }
		]);
	});

	test('one with a payout in progress can be neither replaced nor removed', async () => {
		const { seller } = await storeWithPayout();
		const [account] = await accounts(seller);

		expect((await add(seller, { replaceExisting: true })).status).toBe(409);
		expect((await remove(seller, account!.id)).status).toBe(409);
		expect(await accounts(seller)).toMatchObject([{ status: 'Active' }]);
	});

	test('a removed one comes back with a fresh recipient, within the limit', async () => {
		const seller = await scenarios.merchant(prisma);
		await add(seller);
		const [original] = await accounts(seller);
		await remove(seller, original!.id);
		await add(seller, { bankAccountNumber: '9998887776' });

		expect((await add(seller)).status).toBe(409);

		const other = (await accounts(seller))[1]!;
		await remove(seller, other.id);

		expect((await add(seller)).body.payoutAccount.id).toBe(original!.id);
		const [restored] = await accounts(seller);
		expect(restored).toMatchObject({ status: 'Active', isDefault: true });
		expect(restored!.recipientRef).not.toBe(original!.recipientRef);
		expect(await accounts(seller)).toHaveLength(2);
	});

	test("another store's cannot be used, removed or made default", async () => {
		const seller = await scenarios.storeWithBalance(prisma);
		const rival = await scenarios.storeWithBalance(prisma);
		const { id } = seller.payoutAccount;

		const used = await send('POST', '/stores/current/payouts', {
			as: as(rival),
			body: { amount: 1, payoutAccountId: id }
		});
		const madeDefault = await send(
			'POST',
			`/stores/current/payout-accounts/${id}/default`,
			{ as: as(rival) }
		);

		expect(used.status).toBe(404);
		expect(madeDefault.status).toBe(404);
		expect((await remove(rival, id)).status).toBe(404);
		expect(await accounts(seller)).toMatchObject([{ status: 'Active' }]);
	});

	test('an admin manages those of the store in the path', async () => {
		const seller = await scenarios.merchant(prisma);
		const path = `/admin/stores/${seller.store.id}/payout-accounts`;

		const added = await send('POST', path, { as: admin, body: details });
		const listed = await send('GET', path, { as: admin });
		const { id } = added.body.payoutAccount;

		expect(listed.body.payoutAccounts).toMatchObject([{ id, isDefault: true }]);

		await send('DELETE', `${path}/${id}`, { as: admin });

		expect(await accounts(seller)).toMatchObject([{ status: 'Inactive' }]);
		expect(
			(await send('GET', path, { as: admin })).body.payoutAccounts
		).toEqual([]);
	});

	test('a manager cannot use the admin routes', async () => {
		const seller = await scenarios.merchant(prisma);

		const { status } = await send(
			'POST',
			`/admin/stores/${seller.store.id}/payout-accounts`,
			{ as: as(seller), body: details }
		);

		expect(status).toBe(403);
		expect(await accounts(seller)).toHaveLength(0);
	});
});
