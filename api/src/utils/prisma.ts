import { Prisma } from '../generated/prisma/client';
import type { PrismaClient, TransactionClient } from '../config/prisma';

const SERIALIZATION_FAILURE_CODES = new Set(['P2034', '40001', '40P01']);

type DatabaseError = {
	code?: unknown;
	cause?: { originalCode?: unknown };
	meta?: { driverAdapterError?: { cause?: { originalCode?: unknown } } };
} | null;

// A conflict found at commit reaches us as the driver adapter's own error,
// with Postgres' code on `cause` and no Prisma code. One found by a raw query
// is wrapped in Prisma's P2010, with that error in `meta`.
export const isSerializationFailure = (error: unknown): boolean => {
	const { code, cause, meta } = (error ?? {}) as NonNullable<DatabaseError>;
	return [
		code,
		cause?.originalCode,
		meta?.driverAdapterError?.cause?.originalCode
	].some(c => typeof c === 'string' && SERIALIZATION_FAILURE_CODES.has(c));
};

const BACKOFF_MS = [50, 100, 200];

export const runSerializable = async <T>(
	prisma: PrismaClient,
	fn: (tx: TransactionClient) => Promise<T>
): Promise<T> => {
	let lastError: unknown;

	for (let attempt = 0; attempt <= BACKOFF_MS.length; attempt++) {
		try {
			return await prisma.$transaction(fn, {
				isolationLevel: Prisma.TransactionIsolationLevel.Serializable
			});
		} catch (error) {
			lastError = error;
			if (!isSerializationFailure(error) || attempt === BACKOFF_MS.length) {
				throw error;
			}
			await new Promise(resolve => setTimeout(resolve, BACKOFF_MS[attempt]));
		}
	}

	throw lastError;
};
