-- CreateIndex
CREATE UNIQUE INDEX "WebhookEvent_provider_eventType_externalId_key" ON "WebhookEvent"("provider", "eventType", "externalId");

-- DropIndex
DROP INDEX "WebhookEvent_provider_externalId_key";
