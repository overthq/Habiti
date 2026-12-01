import type { Context } from 'hono';

import type { AppEnv } from '../../types/hono';
import { track } from '../analytics';
import type { StripUndefined } from '../../utils/objects';

import * as PushTokenData from '../data/pushTokens';
import * as SessionData from '../data/sessions';
import * as StoreData from '../data/stores';

import { NotificationType } from '../notifications';

import { OrderFilters, ProductFilters } from '../../utils/queries';
import { assertStoreScope, requireUser } from './permissions';

import { LogicError } from './errors';
import { ProductStatus } from '../../generated/prisma/client';

interface CreateStoreInput {
	name: string;
	description?: string | undefined;
	website?: string | undefined;
	twitter?: string | undefined;
	instagram?: string | undefined;
	whatsapp?: string | null | undefined;
}

export const createStore = async (
	c: Context<AppEnv>,
	input: CreateStoreInput
) => {
	const auth = requireUser(c);

	const store = await StoreData.createStore(
		c.var.prisma,
		{
			...(input as StripUndefined<CreateStoreInput>),
			userId: auth.id
		},
		c.var.isAdmin
	);

	track(c, 'store_created', store.id, {
		storeId: store.id,
		storeName: store.name,
		hasDescription: !!store.description,
		hasWebsite: !!store.website,
		hasSocialMedia: !!(store.twitter || store.instagram),
		hasWhatsapp: !!store.whatsapp
	});

	return store;
};

interface AdminCreateStoreInput {
	name: string;
	description?: string | undefined;
}

/**
 * Admin-created stores start with no manager: the admin is provisioning the
 * store, not claiming it. `createStore` above attaches its caller instead.
 */
export const adminCreateStore = async (
	c: Context<AppEnv>,
	input: AdminCreateStoreInput
) => {
	if (!c.var.isAdmin) {
		throw new LogicError('Forbidden');
	}

	return StoreData.createStore(
		c.var.prisma,
		input as StripUndefined<AdminCreateStoreInput>,
		true
	);
};

interface UpdateStoreInput {
	storeId: string;
	name?: string | undefined;
	description?: string | undefined;
	website?: string | undefined;
	twitter?: string | undefined;
	instagram?: string | undefined;
	whatsapp?: string | null | undefined;
	unlisted?: boolean | undefined;
	imageUrl?: string | undefined;
	imagePublicId?: string | undefined;
}

export const updateStore = async (
	c: Context<AppEnv>,
	input: UpdateStoreInput
) => {
	const { storeId, ...updateData } = input;

	assertStoreScope(c, storeId);

	const existingStore = await StoreData.getStoreByIdWithManagers(
		c.var.prisma,
		storeId
	);

	if (!existingStore) {
		throw new LogicError('StoreNotFound');
	}

	const store = await StoreData.updateStore(
		c.var.prisma,
		storeId,
		updateData as StripUndefined<typeof updateData>,
		c.var.isAdmin
	);

	track(c, 'store_updated', storeId, {
		storeId: store.id,
		storeName: store.name,
		updatedFields: Object.keys(updateData)
	});

	return store;
};

export const getStoreById = async (c: Context<AppEnv>, storeId: string) => {
	const storeWithCount = await StoreData.getStoreByIdWithProducts(
		c.var.prisma,
		storeId,
		c.var.isAdmin,
		c.var.isAdmin ? undefined : { status: ProductStatus.Active }
	);

	if (!storeWithCount) {
		throw new LogicError('StoreNotFound');
	}

	const { _count, ...rest } = storeWithCount;
	const store = { ...rest, followerCount: _count.followers };

	const storeViewerContext = c.var.auth?.id
		? await StoreData.getStoreViewerContext(
				c.var.prisma,
				c.var.auth.id,
				store.id
			)
		: null;

	track(c, 'store_viewed', storeId, {
		storeId: store.id,
		storeName: store.name
	});

	return { store, viewerContext: storeViewerContext };
};

interface DeleteStoreInput {
	storeId: string;
}

export const deleteStore = async (
	c: Context<AppEnv>,
	input: DeleteStoreInput
) => {
	const auth = requireUser(c);
	const { storeId } = input;

	const store = await StoreData.getStoreByIdWithManagers(c.var.prisma, storeId);

	if (!store) {
		throw new LogicError('StoreNotFound');
	}

	const isCurrentUserManager = store.managers.some(
		m => m.managerId === auth.id
	);

	if (!isCurrentUserManager) {
		throw new LogicError('CannotManageStore');
	}

	// A store that has handled money keeps its ledger; `unlisted` is the way to
	// take it out of circulation. Without this check the delete fails on the
	// foreign key instead.
	const ledgerAccounts = await c.var.prisma.ledgerAccount.count({
		where: { storeId }
	});

	if (ledgerAccounts > 0) {
		throw new LogicError('HasLedgerHistory');
	}

	await StoreData.deleteStore(c.var.prisma, storeId);

	track(c, 'store_deleted', storeId, {
		storeId: store.id,
		storeName: store.name
	});

	return store;
};

export const adminDeleteStore = async (c: Context<AppEnv>, storeId: string) => {
	if (!c.var.isAdmin) {
		throw new LogicError('Forbidden');
	}

	const store = await StoreData.getStoreById(c.var.prisma, storeId);

	if (!store) {
		throw new LogicError('StoreNotFound');
	}

	// Same Restrict-linked ledger accounts as `deleteStore`: being an admin does
	// not make the foreign key go away.
	const ledgerAccounts = await c.var.prisma.ledgerAccount.count({
		where: { storeId }
	});

	if (ledgerAccounts > 0) {
		throw new LogicError('HasLedgerHistory');
	}

	await StoreData.deleteStore(c.var.prisma, storeId);

	track(c, 'store_deleted', storeId, {
		storeId: store.id,
		storeName: store.name,
		adminInitiated: true
	});

	return store;
};

interface CreateStoreManagerInput {
	storeId: string;
	userId: string;
}

export const createStoreManager = async (
	c: Context<AppEnv>,
	input: CreateStoreManagerInput
) => {
	const auth = requireUser(c);
	const { storeId, userId } = input;

	const store = await StoreData.getStoreByIdWithManagers(c.var.prisma, storeId);

	if (!store) {
		throw new LogicError('StoreNotFound');
	}

	const isCurrentUserManager = store.managers.some(
		m => m.managerId === auth.id
	);

	if (!isCurrentUserManager) {
		throw new LogicError('CannotManageStore');
	}

	const manager = await StoreData.createStoreManager(c.var.prisma, {
		storeId,
		userId
	});

	track(c, 'store_manager_added', storeId, {
		storeId,
		managerId: userId,
		storeName: store.name
	});

	return manager;
};

interface RemoveStoreManagerInput {
	storeId: string;
	userId: string;
}

export const removeStoreManager = async (
	c: Context<AppEnv>,
	input: RemoveStoreManagerInput
) => {
	const auth = requireUser(c);
	const { storeId, userId } = input;

	const store = await StoreData.getStoreByIdWithManagers(c.var.prisma, storeId);

	if (!store) {
		throw new LogicError('StoreNotFound');
	}

	const isCurrentUserManager = store.managers.some(
		m => m.managerId === auth.id
	);

	if (!isCurrentUserManager) {
		throw new LogicError('CannotManageStore');
	}

	if (store.managers.length <= 1) {
		throw new LogicError('CannotRemoveLastManager');
	}

	await StoreData.removeStoreManager(c.var.prisma, storeId, userId);

	const sessions = await SessionData.getUserSessions(c.var.prisma, userId);

	await Promise.all(
		sessions.map(session => SessionData.denySession(c.var.redis, session.id))
	);

	track(c, 'store_manager_removed', storeId, {
		storeId,
		removedManagerId: userId,
		storeName: store.name
	});

	return { success: true };
};

interface FollowStoreInput {
	storeId: string;
}

export const followStore = async (
	c: Context<AppEnv>,
	input: FollowStoreInput
) => {
	const auth = requireUser(c);
	const { storeId } = input;

	const store = await StoreData.getStoreByIdWithFollowers(
		c.var.prisma,
		storeId
	);

	if (!store) {
		throw new LogicError('StoreNotFound');
	}

	const isAlreadyFollowing = store.followers.some(
		f => f.followerId === auth.id
	);

	if (isAlreadyFollowing) {
		throw new LogicError('AlreadyFollowing');
	}

	const follower = await StoreData.followStore(c.var.prisma, {
		storeId,
		userId: auth.id
	});

	if (auth.anonymous) return follower;

	const pushTokens = await PushTokenData.getStorePushTokens(
		c.var.prisma,
		storeId
	);

	for (const pushToken of pushTokens) {
		if (pushToken) {
			c.var.services.notifications.queueNotification({
				type: NotificationType.NewFollower,
				data: { followerName: auth.name },
				recipientTokens: [pushToken]
			});
		}
	}

	track(c, 'store_followed', storeId, { storeId, storeName: store.name });

	return follower;
};

interface UnfollowStoreInput {
	storeId: string;
}

export const unfollowStore = async (
	c: Context<AppEnv>,
	input: UnfollowStoreInput
) => {
	const auth = requireUser(c);
	const { storeId } = input;

	const store = await StoreData.getStoreByIdWithFollowers(
		c.var.prisma,
		storeId
	);

	if (!store) {
		throw new LogicError('StoreNotFound');
	}

	const isFollowing = store.followers.some(f => f.followerId === auth.id);

	if (!isFollowing) {
		throw new LogicError('NotFollowing');
	}

	const follower = await StoreData.unfollowStore(c.var.prisma, {
		storeId,
		userId: auth.id
	});

	if (auth.anonymous) return follower;

	track(c, 'store_unfollowed', storeId, { storeId, storeName: store.name });

	return follower;
};

export const getStoresByUserId = async (c: Context<AppEnv>, userId: string) => {
	if (!c.var.auth?.id || userId !== c.var.auth.id) {
		throw new LogicError('Forbidden');
	}

	return StoreData.getStoresByUserId(c.var.prisma, userId);
};

export const getFollowedStores = async (c: Context<AppEnv>, userId: string) => {
	if (!c.var.auth?.id || userId !== c.var.auth.id) {
		throw new LogicError('Forbidden');
	}

	return StoreData.getFollowedStores(c.var.prisma, userId);
};

export const getStores = async (c: Context<AppEnv>, query: any) => {
	return StoreData.getStores(c.var.prisma, query);
};

export const getStoreManagers = async (
	c: Context<AppEnv>,
	storeId: string,
	query: any
) => {
	return StoreData.getStoreManagers(
		c.var.prisma,
		storeId,
		query,
		c.var.isAdmin
	);
};

export const getStoresByManagerId = async (
	c: Context<AppEnv>,
	userId: string
) => {
	return StoreData.getStoresByManagerId(c.var.prisma, userId);
};

export const getStoreProducts = async (
	c: Context<AppEnv>,
	storeId: string,
	filters?: ProductFilters
) => {
	return StoreData.getStoreProducts(
		c.var.prisma,
		storeId,
		c.var.isAdmin,
		filters
	);
};

export const getStoreOrders = async (
	c: Context<AppEnv>,
	storeId: string,
	filters?: OrderFilters,
	options?: { excludePaymentPending?: boolean }
) => {
	return StoreData.getStoreOrders(
		c.var.prisma,
		storeId,
		c.var.isAdmin,
		filters,
		options
	);
};

export const getStoreCustomer = async (
	c: Context<AppEnv>,
	storeId: string,
	userId: string
) => {
	assertStoreScope(c, storeId);

	const customer = await StoreData.getStoreCustomer(
		c.var.prisma,
		storeId,
		userId
	);

	if (!customer) {
		throw new LogicError('UserNotFound');
	}

	return customer;
};

export const getTrendingStores = async (
	c: Context<AppEnv>,
	options: StoreData.GetTrendingStoresOptions = {}
) => {
	return StoreData.getTrendingStores(c.var.prisma, options);
};
