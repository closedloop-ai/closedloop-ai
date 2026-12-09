-- CreateEnum
CREATE TYPE "NotificationType" AS ENUM ('mention', 'thread_reply', 'subscribed_artifact_comment', 'review_request', 'ownership_change', 'collaborator_added');

-- CreateEnum
CREATE TYPE "NotificationCategory" AS ENUM ('direct', 'conversation');

-- CreateEnum
CREATE TYPE "NotificationSource" AS ENUM ('native', 'external');

-- CreateEnum
CREATE TYPE "NotificationActorKind" AS ENUM ('user', 'agent', 'external');

-- CreateEnum
CREATE TYPE "ArtifactSubscriptionLevel" AS ENUM ('mentions_only', 'subscribed');

-- CreateEnum
CREATE TYPE "ArtifactSubscriptionOrigin" AS ENUM ('manual', 'owner', 'commenter');

-- CreateEnum
CREATE TYPE "NotificationPreferenceScope" AS ENUM ('user', 'project');

-- CreateEnum
CREATE TYPE "NotificationDeviceKind" AS ENUM ('web_push', 'desktop');

-- CreateEnum
CREATE TYPE "NotificationChannel" AS ENUM ('web_push', 'desktop', 'email');

-- CreateEnum
CREATE TYPE "NotificationDeliveryStatus" AS ENUM ('pending', 'sent', 'dead', 'skipped');

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "recipient_id" UUID NOT NULL,
    "type" "NotificationType" NOT NULL,
    "category" "NotificationCategory" NOT NULL,
    "source" "NotificationSource" NOT NULL,
    "artifact_id" UUID,
    "artifact_type" "ArtifactType",
    "external_ref" JSONB,
    "project_id" UUID,
    "thread_id" TEXT,
    "comment_id" UUID,
    "actor_id" UUID,
    "actor_kind" "NotificationActorKind" NOT NULL,
    "payload" JSONB,
    "read_at" TIMESTAMP(3),
    "archived_at" TIMESTAMP(3),
    "bookmarked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_activity_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "artifact_subscriptions" (
    "organization_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "artifact_id" UUID NOT NULL,
    "level" "ArtifactSubscriptionLevel" NOT NULL,
    "origin" "ArtifactSubscriptionOrigin" NOT NULL,

    CONSTRAINT "artifact_subscriptions_pkey" PRIMARY KEY ("user_id","artifact_id")
);

-- CreateTable
CREATE TABLE "thread_subscriptions" (
    "organization_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "thread_id" UUID NOT NULL,

    CONSTRAINT "thread_subscriptions_pkey" PRIMARY KEY ("user_id","thread_id")
);

-- CreateTable
CREATE TABLE "notification_preferences" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "type" "NotificationType" NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "scope_type" "NotificationPreferenceScope" NOT NULL,
    "scope_id" UUID,

    CONSTRAINT "notification_preferences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_devices" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" "NotificationDeviceKind" NOT NULL,
    "endpoint" TEXT,
    "token" TEXT,
    "keys" JSONB,
    "platform" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMP(3),

    CONSTRAINT "notification_devices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_deliveries" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "recipient_id" UUID NOT NULL,
    "notification_id" UUID NOT NULL,
    "channel" "NotificationChannel" NOT NULL,
    "device_id" UUID,
    "status" "NotificationDeliveryStatus" NOT NULL DEFAULT 'pending',
    "claim_generation" INTEGER NOT NULL DEFAULT 0,
    "claimed_at" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_error_code" VARCHAR(64),
    "provider_message_id" TEXT,
    "settled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
-- index-lock-ok(notifications): table is created empty in this same migration so its indexes build against zero rows before any writer can reach it, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma executes together
CREATE INDEX IF NOT EXISTS "notifications_recipient_id_archived_at_last_activity_at_idx" ON "notifications"("recipient_id", "archived_at", "last_activity_at" DESC);

-- CreateIndex
-- index-lock-ok(notifications): table is created empty in this same migration so its indexes build against zero rows before any writer can reach it, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma executes together
CREATE INDEX IF NOT EXISTS "notifications_unread_idx" ON "notifications"("organization_id", "recipient_id") WHERE ((read_at IS NULL) AND (archived_at IS NULL));

-- CreateIndex
-- index-lock-ok(notifications): table is created empty in this same migration so its indexes build against zero rows before any writer can reach it, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma executes together
CREATE UNIQUE INDEX IF NOT EXISTS "notifications_recipient_id_thread_id_key" ON "notifications"("recipient_id", "thread_id");

-- CreateIndex
-- index-lock-ok(artifact_subscriptions): table is created empty in this same migration so its indexes build against zero rows before any writer can reach it, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma executes together
CREATE INDEX IF NOT EXISTS "artifact_subscriptions_organization_id_artifact_id_level_idx" ON "artifact_subscriptions"("organization_id", "artifact_id", "level");

-- CreateIndex
-- index-lock-ok(thread_subscriptions): table is created empty in this same migration so its indexes build against zero rows before any writer can reach it, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma executes together
CREATE INDEX IF NOT EXISTS "thread_subscriptions_organization_id_thread_id_idx" ON "thread_subscriptions"("organization_id", "thread_id");

-- CreateIndex
-- index-lock-ok(notification_preferences): table is created empty in this same migration so its indexes build against zero rows before any writer can reach it, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma executes together
CREATE INDEX IF NOT EXISTS "notification_preferences_organization_id_user_id_idx" ON "notification_preferences"("organization_id", "user_id");

-- CreateIndex
-- index-lock-ok(notification_preferences): table is created empty in this same migration so its indexes build against zero rows before any writer can reach it, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma executes together
CREATE UNIQUE INDEX IF NOT EXISTS "notification_preferences_user_key" ON "notification_preferences"("user_id", "type") WHERE (scope_id IS NULL);

-- CreateIndex
-- index-lock-ok(notification_preferences): table is created empty in this same migration so its indexes build against zero rows before any writer can reach it, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma executes together
CREATE UNIQUE INDEX IF NOT EXISTS "notification_preferences_project_key" ON "notification_preferences"("user_id", "type", "scope_id") WHERE (scope_id IS NOT NULL);

-- CreateIndex
-- index-lock-ok(notification_devices): table is created empty in this same migration so its indexes build against zero rows before any writer can reach it, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma executes together
CREATE INDEX IF NOT EXISTS "notification_devices_organization_id_user_id_kind_idx" ON "notification_devices"("organization_id", "user_id", "kind");

-- CreateIndex
-- index-lock-ok(notification_deliveries): table is created empty in this same migration so its indexes build against zero rows before any writer can reach it, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma executes together
CREATE INDEX IF NOT EXISTS "notification_deliveries_device_id_idx" ON "notification_deliveries"("device_id");

-- CreateIndex
-- index-lock-ok(notification_deliveries): table is created empty in this same migration so its indexes build against zero rows before any writer can reach it, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma executes together
CREATE INDEX IF NOT EXISTS "notification_deliveries_pending_idx" ON "notification_deliveries"("next_attempt_at") WHERE (status = 'pending'::"NotificationDeliveryStatus");

-- CreateIndex
-- index-lock-ok(notification_deliveries): table is created empty in this same migration so its indexes build against zero rows before any writer can reach it, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma executes together
CREATE UNIQUE INDEX IF NOT EXISTS "notification_deliveries_notification_id_channel_device_id_key" ON "notification_deliveries"("notification_id", "channel", "device_id") NULLS NOT DISTINCT;

-- AddForeignKey
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_notification_id_fkey" FOREIGN KEY ("notification_id") REFERENCES "notifications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "notification_devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Prisma cannot express NULLS NOT DISTINCT or CHECK constraints. A nullable
-- device identity is still unique for future device-less channels (Postgres 15+).
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_scope_check"
  CHECK ((scope_type = 'user' AND scope_id IS NULL) OR (scope_type = 'project' AND scope_id IS NOT NULL));
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_attempts_check"
  CHECK (attempts >= 0 AND claim_generation >= 0);
