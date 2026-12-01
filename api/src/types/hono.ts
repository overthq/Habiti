import type { RedisClient } from 'bun';
import type Services from '../services';
import type { Logger } from '../services/logger';
import type { PrismaClient } from '../config/prisma';

export type AuthPayload = {
	id: string;
	name: string;
	email: string | null;
	role: 'admin' | 'user';
	typ?: 'access' | 'refresh';
	anonymous?: boolean;
	sessionId?: string;
	storeId?: string;
};

export type AppVariables = {
	auth: AuthPayload | undefined;
	jwtPayload: AuthPayload;
	prisma: PrismaClient;
	redis: RedisClient;
	services: Services;
	storeId: string | undefined;
	isAdmin: boolean;
	logger: Logger;
	requestId: string;
	traceId: string;
};

export type AppEnv = {
	Variables: AppVariables;
};
