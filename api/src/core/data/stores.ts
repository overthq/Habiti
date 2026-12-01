import type { PrismaClient, TransactionClient } from '../../config/prisma';
import * as Shapes from './shapes';

interface CreateStoreParams {
	userId?: string;
	name: string;
	description?: string;
	website?: string;
	twitter?: string;
	instagram?: string;
	whatsapp?: string | null;
}

export const createStore = async (
	prisma: PrismaClient,
	params: CreateStoreParams,
	admin: boolean
) => {
	const { userId, ...rest } = params;

	const store = await prisma.store.create({
		data: {
			...rest,
			...(userId ? { managers: { create: { managerId: userId } } } : {})
		},
		select: admin ? Shapes.adminStore : Shapes.store
	});

	return store;
};

export const getStoreByIdWithFollowers = async (
	prisma: PrismaClient,
	storeId: string
) => {
	const store = await prisma.store.findUnique({
		where: { id: storeId },
		include: { followers: true }
	});

	return store;
};

export const getStoreByIdWithManagers = async (
	prisma: PrismaClient,
	storeId: string
) => {
	const store = await prisma.store.findUnique({
		where: { id: storeId },
		include: { managers: true }
	});

	return store;
};

// Nothing in the payout request writes the store row before the balance
// check, so without this lock two concurrent requests can both read the same
// balance and both be approved.
export const lockStoreBalance = async (
	tx: TransactionClient,
	storeId: string
) => {
	const rows = await tx.$queryRaw<
		{ realizedRevenue: bigint; paidOut: bigint; pendingPayouts: bigint }[]
	>`
		SELECT "realizedRevenue", "paidOut", "pendingPayouts"
		FROM "Store"
		WHERE "id" = ${storeId}
		FOR UPDATE
	`;

	return rows[0] ?? null;
};

interface CreateStoreManagerParams {
	storeId: string;
	userId: string;
}

export const createStoreManager = async (
	prisma: PrismaClient,
	params: CreateStoreManagerParams
) => {
	const manager = await prisma.storeManager.create({
		data: {
			...params,
			managerId: params.userId
		}
	});

	return manager;
};

export const removeStoreManager = async (
	prisma: PrismaClient,
	storeId: string,
	userId: string
) => {
	await prisma.storeManager.delete({
		where: {
			storeId_managerId: {
				managerId: userId,
				storeId
			}
		}
	});
};

export const getStoresByUserId = async (
	prisma: PrismaClient,
	userId: string
) => {
	const stores = await prisma.store.findMany({
		where: { managers: { some: { managerId: userId } } },
		select: Shapes.store
	});

	return stores;
};

export const getFollowedStores = async (
	prisma: PrismaClient,
	userId: string
) => {
	const followedStores = await prisma.storeFollower.findMany({
		where: { followerId: userId },
		select: { store: { select: Shapes.store } }
	});

	return followedStores.map(f => f.store);
};
