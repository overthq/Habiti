import argon2 from 'argon2';
import { randomUUID } from 'crypto';

import {
	AccountKind,
	LedgerReason,
	OrderStatus,
	ProductStatus
} from '../generated/prisma/client';
import type { PrismaClient } from '../config/prisma';
import { moveMoney } from '../core/data/ledger';
import * as OrderData from '../core/data/orders';
import { getEmailCacheKey } from '../core/logic/auth';
import { UPDATE_EMAIL_KEY_PREFIX } from '../core/logic/users';
import redis from '../config/redis';

const SAMPLE_IMAGE =
	'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mN4+P//fwAJhAPm5DGFMwAAAABJRU5ErkJggg==';

const suffix = () => randomUUID().slice(0, 8);

const e2eEmail = (name: string) =>
	`${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${suffix()}@e2e.habiti.test`;

const createUser = (prisma: PrismaClient, input: { name?: string } = {}) => {
	const name = input.name ?? 'Test Shopper';

	return prisma.user.create({
		data: { name, email: e2eEmail(name) }
	});
};

const createStore = (prisma: PrismaClient, input: { managerId: string }) =>
	prisma.store.create({
		data: {
			name: `Store ${suffix()}`,
			description: 'A store created for testing.',
			managers: { create: { managerId: input.managerId } },
			addresses: {
				create: {
					name: 'Main shop',
					line1: '12 Admiralty Way',
					city: 'Lekki',
					state: 'Lagos',
					country: 'Nigeria'
				}
			}
		}
	});

const createProduct = (
	prisma: PrismaClient,
	input: {
		storeId: string;
		name: string;
		unitPrice?: number;
		status?: ProductStatus;
		options?: Record<string, string[]>;
		categoryIds?: string[];
	}
) =>
	prisma.product.create({
		data: {
			storeId: input.storeId,
			name: input.name,
			description: 'A product created for testing.',
			unitPrice: input.unitPrice ?? 500_000,
			quantity: 10,
			status: input.status ?? ProductStatus.Active,
			images: {
				create: {
					path: SAMPLE_IMAGE,
					publicId: `e2e-${suffix()}`
				}
			},
			options: {
				create: Object.entries(input.options ?? {}).map(([name, values]) => ({
					name,
					values: { create: values.map(value => ({ name: value })) }
				}))
			},
			categories: {
				create: (input.categoryIds ?? []).map(categoryId => ({ categoryId }))
			}
		}
	});

const createCategory = (
	prisma: PrismaClient,
	data: { storeId: string; name: string }
) => prisma.storeProductCategory.create({ data });

const createCart = (
	prisma: PrismaClient,
	input: {
		userId: string;
		storeId: string;
		productIds: string[];
	}
) =>
	prisma.cart.create({
		data: {
			userId: input.userId,
			storeId: input.storeId,
			products: {
				create: input.productIds.map(productId => ({ productId, quantity: 1 }))
			}
		}
	});

const createCard = (
	prisma: PrismaClient,
	input: { userId: string; email: string; declines?: boolean }
) =>
	prisma.card.create({
		data: {
			userId: input.userId,
			email: input.email,
			authorizationCode: `AUTH_${input.declines ? 'decline_' : ''}${suffix()}`,
			signature: `SIG_${suffix()}`,
			cardType: 'visa',
			last4: input.declines ? '0002' : '4081',
			expMonth: '12',
			expYear: '2030',
			bin: '408408',
			bank: 'Test Bank',
			countryCode: 'NG'
		}
	});

const createOrder = async (
	prisma: PrismaClient,
	input: {
		userId: string;
		storeId: string;
		products: { id: string; unitPrice: number }[];
		status?: OrderStatus;
	}
) => {
	const total = input.products.reduce((sum, p) => sum + p.unitPrice, 0);
	const paid = input.status !== OrderStatus.PaymentPending;

	const store = await prisma.store.update({
		where: { id: input.storeId },
		data: { orderCount: { increment: 1 } },
		select: { orderCount: true }
	});

	const order = await prisma.order.create({
		data: {
			userId: input.userId,
			storeId: input.storeId,
			serialNumber: store.orderCount,
			total,
			status: paid ? OrderStatus.Pending : OrderStatus.PaymentPending
		}
	});

	await prisma.orderProduct.createMany({
		data: input.products.map(product => ({
			orderId: order.id,
			productId: product.id,
			unitPrice: product.unitPrice,
			quantity: 1
		}))
	});

	if (!paid) return order;

	return prisma.$transaction(async tx => {
		await moveMoney(tx, {
			key: `order:${order.id}:paid`,
			reason: LedgerReason.OrderPaid,
			amount: BigInt(total),
			from: { kind: AccountKind.PlatformCash },
			to: { kind: AccountKind.Unrealized, storeId: input.storeId },
			description: 'Payment confirmed',
			orderId: order.id
		});

		if (!input.status || input.status === OrderStatus.Pending) return order;

		return OrderData.updateOrderStatus(tx, order, input.status);
	});
};

const fundStore = (
	prisma: PrismaClient,
	input: { storeId: string; amount: number }
) =>
	prisma.$transaction(tx =>
		moveMoney(tx, {
			key: `store:${input.storeId}:opening:${suffix()}`,
			reason: LedgerReason.OpeningBalance,
			amount: BigInt(input.amount),
			from: { kind: AccountKind.PlatformCash },
			to: { kind: AccountKind.Available, storeId: input.storeId },
			description: 'Opening balance'
		})
	);

const createPayoutAccount = (
	prisma: PrismaClient,
	input: { storeId: string }
) =>
	prisma.storePayoutAccount.create({
		data: {
			storeId: input.storeId,
			accountNumber: '0123456789',
			bankCode: '058',
			bankName: 'Guaranty Trust Bank',
			accountName: 'E2E TEST ACCOUNT',
			recipientRef: `RCP_${suffix()}`,
			isDefault: true,
			verifiedAt: new Date()
		}
	});

export const verificationCode = async (email: string) => {
	for (let i = 0; i < 50; i++) {
		const code = await redis.get(getEmailCacheKey(email));
		if (code) return code;

		for (const key of await redis.keys(`${UPDATE_EMAIL_KEY_PREFIX}*`)) {
			const pending = JSON.parse((await redis.get(key)) ?? '{}');
			if (pending.sentTo === email) return pending.code as string;
		}

		await Bun.sleep(200);
	}

	throw new Error(`No verification code for ${email}`);
};

export const scenarios = {
	admin: async (prisma: PrismaClient) => {
		const password = 'password';
		const admin = await prisma.admin.create({
			data: {
				name: 'Test Admin',
				email: e2eEmail('admin'),
				passwordHash: await argon2.hash(password)
			}
		});

		return { email: admin.email, password };
	},

	merchant: async (prisma: PrismaClient) => {
		const merchant = await createUser(prisma, { name: 'Test Merchant' });
		const store = await createStore(prisma, { managerId: merchant.id });

		return { merchant, store };
	},

	storeWithProducts: async (prisma: PrismaClient) => {
		const { merchant, store } = await scenarios.merchant(prisma);
		const category = await createCategory(prisma, {
			storeId: store.id,
			name: 'Shoes'
		});
		const products = await Promise.all([
			createProduct(prisma, {
				storeId: store.id,
				name: 'Canvas Sneakers',
				unitPrice: 2_500_000,
				options: { Size: ['41', '42', '43'] },
				categoryIds: [category.id]
			}),
			createProduct(prisma, {
				storeId: store.id,
				name: 'Leather Belt',
				unitPrice: 800_000
			}),
			createProduct(prisma, {
				storeId: store.id,
				name: 'Draft Hat',
				status: ProductStatus.Draft
			})
		]);

		return { merchant, store, category, products };
	},

	shopperWithCart: async (prisma: PrismaClient) => {
		const { merchant, store, products } =
			await scenarios.storeWithProducts(prisma);
		const shopper = await createUser(prisma);
		const cart = await createCart(prisma, {
			userId: shopper.id,
			storeId: store.id,
			productIds: [products[0].id, products[1].id]
		});

		return { merchant, store, products, shopper, cart };
	},

	shopperWithCards: async (prisma: PrismaClient) => {
		const state = await scenarios.shopperWithCart(prisma);
		const owner = { userId: state.shopper.id, email: state.shopper.email! };
		const card = await createCard(prisma, owner);
		const decliningCard = await createCard(prisma, {
			...owner,
			declines: true
		});

		return { ...state, card, decliningCard };
	},

	storeWithOrders: async (prisma: PrismaClient) => {
		const { merchant, store, products } =
			await scenarios.storeWithProducts(prisma);
		const shopper = await createUser(prisma, { name: 'Ada Obi' });
		const [unpaid, pending, readyForPickup, completed] = [
			await createOrder(prisma, {
				userId: shopper.id,
				storeId: store.id,
				products: [products[1]],
				status: OrderStatus.PaymentPending
			}),
			await createOrder(prisma, {
				userId: shopper.id,
				storeId: store.id,
				products: [products[0]]
			}),
			await createOrder(prisma, {
				userId: shopper.id,
				storeId: store.id,
				products: [products[1]],
				status: OrderStatus.ReadyForPickup
			}),
			await createOrder(prisma, {
				userId: shopper.id,
				storeId: store.id,
				products: [products[0], products[1]],
				status: OrderStatus.Completed
			})
		];

		return {
			merchant,
			store,
			products,
			shopper,
			orders: { unpaid, pending, readyForPickup, completed }
		};
	},

	storeWithBalance: async (prisma: PrismaClient) => {
		const { merchant, store } = await scenarios.merchant(prisma);
		await fundStore(prisma, { storeId: store.id, amount: 10_000_000 });
		const payoutAccount = await createPayoutAccount(prisma, {
			storeId: store.id
		});

		return { merchant, store, payoutAccount };
	}
};
