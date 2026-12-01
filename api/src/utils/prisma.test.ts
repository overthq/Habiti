import { describe, expect, test } from 'bun:test';

import type { PrismaClient } from '../config/prisma';
import { isSerializationFailure, runSerializable } from './prisma';

const commitConflict = Object.assign(new Error('TransactionWriteConflict'), {
	name: 'DriverAdapterError',
	cause: { originalCode: '40001', kind: 'TransactionWriteConflict' }
});

describe('isSerializationFailure', () => {
	test('matches Prisma and driver adapter conflict errors', () => {
		expect(isSerializationFailure({ code: 'P2034' })).toBe(true);
		expect(isSerializationFailure(commitConflict)).toBe(true);
		expect(isSerializationFailure({ cause: { originalCode: '40P01' } })).toBe(
			true
		);
		expect(
			isSerializationFailure({
				code: 'P2010',
				meta: { driverAdapterError: commitConflict }
			})
		).toBe(true);
	});

	test('ignores other errors', () => {
		expect(isSerializationFailure(new Error('boom'))).toBe(false);
		expect(isSerializationFailure({ code: 'P2002' })).toBe(false);
		expect(isSerializationFailure(null)).toBe(false);
	});
});

describe('runSerializable', () => {
	test('retries a transaction that conflicts at commit', async () => {
		let attempts = 0;
		const prisma = {
			$transaction: async (fn: () => Promise<string>) => {
				attempts++;
				if (attempts === 1) throw commitConflict;
				return fn();
			}
		} as unknown as PrismaClient;

		await expect(runSerializable(prisma, async () => 'done')).resolves.toBe(
			'done'
		);
		expect(attempts).toBe(2);
	});
});
