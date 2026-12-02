import { createHash } from 'crypto';

import {
	type WebhookEvent,
	WebhookEventStatus
} from '../../generated/prisma/client';
import type { PrismaClient } from '../../config/prisma';

export const PAYSTACK_WEBHOOK_PROVIDER = 'paystack';

export const WEBHOOK_MAX_ATTEMPTS = 6;

const UNIQUE_VIOLATION = 'P2002';

export const deriveExternalId = (
	rawBody: string,
	eventId?: string | number | null
): string => {
	if (eventId !== undefined && eventId !== null && eventId !== '') {
		return String(eventId);
	}

	return `sha256:${createHash('sha256').update(rawBody).digest('hex')}`;
};

interface RecordWebhookEventParams {
	provider: string;
	eventType: string;
	externalId: string;
	payload: unknown;
}

// `externalId` is the transfer's or charge's id, which its later events share:
// a transfer can succeed and then be reversed.
//
// Stores a delivery before it is handled, so a crash or a handler error leaves
// a row that can be retried. `done` is set when an earlier delivery of the same
// event already finished; one that failed or never completed is handled again.
export const recordWebhookEvent = async (
	prisma: PrismaClient,
	params: RecordWebhookEventParams
) => {
	try {
		const created = await prisma.webhookEvent.create({
			data: {
				provider: params.provider,
				eventType: params.eventType,
				externalId: params.externalId,
				payload: params.payload as never,
				status: WebhookEventStatus.Received,
				attempts: 1
			},
			select: { id: true }
		});

		return { id: created.id, done: false };
	} catch (error) {
		if ((error as { code?: string } | null)?.code !== UNIQUE_VIOLATION) {
			throw error;
		}

		const existing = await prisma.webhookEvent.update({
			where: {
				provider_eventType_externalId: {
					provider: params.provider,
					eventType: params.eventType,
					externalId: params.externalId
				}
			},
			data: { attempts: { increment: 1 } },
			select: { id: true, status: true }
		});

		return {
			id: existing.id,
			done:
				existing.status === WebhookEventStatus.Processed ||
				existing.status === WebhookEventStatus.Skipped
		};
	}
};

export const markWebhookEventProcessed = async (
	prisma: PrismaClient,
	id: string,
	status: WebhookEventStatus = WebhookEventStatus.Processed
) =>
	prisma.webhookEvent.update({
		where: { id },
		data: { status, processedAt: new Date(), error: null }
	});

export const markWebhookEventFailed = async (
	prisma: PrismaClient,
	id: string,
	error: unknown
) =>
	prisma.webhookEvent.update({
		where: { id },
		data: {
			status: WebhookEventStatus.Failed,
			error: String(
				(error as { message?: string } | null)?.message ?? error
			).slice(0, 1000)
		}
	});

export const getReplayableWebhookEvents = async (
	prisma: PrismaClient,
	provider: string,
	limit = 100
) =>
	prisma.webhookEvent.findMany({
		where: {
			provider,
			status: {
				in: [WebhookEventStatus.Received, WebhookEventStatus.Failed]
			}
		},
		orderBy: { receivedAt: 'asc' },
		take: limit
	});

// `nextAttemptAt` doubles as a lock: a claimed event is not due again until
// its retry, so overlapping runs skip it. Columns hold UTC without a zone.
export const claimRetryableWebhookEvents = (
	prisma: PrismaClient,
	provider: string,
	{ force = false, limit = 100 }: { force?: boolean; limit?: number } = {}
) =>
	prisma.$queryRaw<WebhookEvent[]>`
		UPDATE "WebhookEvent"
		SET
			"attempts" = "attempts" + 1,
			"nextAttemptAt" = (now() AT TIME ZONE 'UTC')
				+ LEAST(power(2, "attempts"), 60) * interval '1 minute'
		WHERE "id" IN (
			SELECT "id" FROM "WebhookEvent"
			WHERE "provider" = ${provider}
				AND "status" IN ('Received', 'Failed')
				AND "receivedAt" < (now() AT TIME ZONE 'UTC') - interval '2 minutes'
				AND (
					${force}::boolean
					OR (
						("nextAttemptAt" IS NULL OR "nextAttemptAt" <= (now() AT TIME ZONE 'UTC'))
						AND "attempts" < ${WEBHOOK_MAX_ATTEMPTS}
					)
				)
			ORDER BY "receivedAt"
			LIMIT ${limit}
			FOR UPDATE SKIP LOCKED
		)
		RETURNING *
	`;
