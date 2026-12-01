import type { PrismaClient } from '../../config/prisma';

interface StoreCardData {
	email: string;
	signature: string;
	authorizationCode: string;
	bin: string;
	last4: string;
	expMonth: string;
	expYear: string;
	bank: string;
	cardType: string;
	countryCode: string;
}

export const storeCard = (
	prisma: PrismaClient,
	userId: string,
	data: StoreCardData
) =>
	prisma.card.upsert({
		where: {
			userId_signature: { userId, signature: data.signature }
		},
		update: {},
		create: {
			email: data.email,
			authorizationCode: data.authorizationCode,
			bin: data.bin,
			last4: data.last4,
			expMonth: data.expMonth,
			expYear: data.expYear,
			bank: data.bank,
			signature: data.signature,
			cardType: data.cardType,
			countryCode: data.countryCode,
			user: { connect: { id: userId } }
		}
	});
