import type { Context } from 'hono';

import type { AppEnv } from '../../types/hono';
import { LogicError } from './errors';

interface StoreScope {
	storeId: string;
	userId: string;
}

export const requireUser = (c: Context<AppEnv>) => {
	if (!c.var.auth) {
		throw new LogicError('NotAuthenticated');
	}

	return c.var.auth;
};

export const assertStoreScope = (
	c: Context<AppEnv>,
	storeId?: string
): StoreScope => {
	const { id: userId } = requireUser(c);

	if (c.var.isAdmin) {
		const target = storeId ?? c.var.storeId;

		if (!target) {
			throw new LogicError('StoreContextRequired');
		}

		return { storeId: target, userId };
	}

	if (!c.var.storeId) {
		throw new LogicError('StoreContextRequired');
	}

	if (storeId && storeId !== c.var.storeId) {
		throw new LogicError('Forbidden');
	}

	return { storeId: c.var.storeId, userId };
};

export const canManageStore = async (c: Context<AppEnv>) => {
	if (!c.var.auth?.id) {
		throw new LogicError('NotAuthenticated');
	}

	if (!c.var.storeId) {
		throw new LogicError('Forbidden');
	}

	const storeManager = await c.var.prisma.storeManager.findUnique({
		where: {
			storeId_managerId: { managerId: c.var.auth.id, storeId: c.var.storeId }
		}
	});

	return !!storeManager;
};
