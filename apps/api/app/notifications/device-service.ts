import { NotificationDeviceKind } from "@repo/api/src/types/notification";
import type {
  NotificationDeviceInput,
  NotificationDeviceRow,
} from "@repo/api/src/types/notification-api";
import { Result, Status } from "@repo/api/src/types/result";
import { Prisma, withDb } from "@repo/database";
import type { NotificationScope } from "./query";

export const notificationDeviceService = {
  list(scope: NotificationScope): Promise<NotificationDeviceRow[]> {
    return withDb(async (db) =>
      (
        await db.notificationDevice.findMany({
          where: scope,
          select: deviceSelect,
          orderBy: { id: "asc" },
        })
      ).map(projectDevice)
    );
  },
  register(scope: NotificationScope, input: NotificationDeviceInput) {
    return withDb.tx(async (tx) => {
      const web = input.kind === NotificationDeviceKind.WebPush;
      await tx.notificationDevice.updateMany({
        where: {
          ...scope,
          kind: input.kind,
          id: { not: input.id },
          ...(web ? { endpoint: input.endpoint } : { token: input.token }),
          revokedAt: null,
        },
        data: { enabled: false, revokedAt: new Date() },
      });
      const rows = await tx.$queryRaw<
        { id: string }[]
      >(Prisma.sql`INSERT INTO notification_devices (id, organization_id, user_id, kind, endpoint, token, keys, platform, enabled, last_seen_at, revoked_at)
        VALUES (${input.id}::uuid, ${scope.organizationId}::uuid, ${scope.userId}::uuid, ${input.kind}::"NotificationDeviceKind", ${web ? input.endpoint : null}, ${web ? null : input.token}, ${web ? JSON.stringify(input.keys) : null}::jsonb, ${web ? null : input.platform}, ${input.enabled}, now(), NULL)
        ON CONFLICT (id) DO UPDATE SET endpoint = EXCLUDED.endpoint, token = EXCLUDED.token, keys = EXCLUDED.keys, platform = EXCLUDED.platform, enabled = EXCLUDED.enabled, last_seen_at = EXCLUDED.last_seen_at, revoked_at = NULL
        WHERE notification_devices.organization_id = EXCLUDED.organization_id AND notification_devices.user_id = EXCLUDED.user_id AND notification_devices.kind = EXCLUDED.kind RETURNING id`);
      return rows.length
        ? Result.ok({ id: input.id })
        : Result.err(Status.NotFound);
    });
  },
  revoke(scope: NotificationScope, id: string) {
    return withDb.tx(async (tx) => {
      await tx.notificationDevice.updateMany({
        where: { ...scope, id, revokedAt: null },
        data: { revokedAt: new Date(), enabled: false },
      });
      return Result.ok(undefined);
    });
  },
};

const deviceSelect = {
  id: true,
  kind: true,
  platform: true,
  enabled: true,
  lastSeenAt: true,
  revokedAt: true,
} satisfies Prisma.NotificationDeviceSelect;
function projectDevice(
  row: Prisma.NotificationDeviceGetPayload<{ select: typeof deviceSelect }>
): NotificationDeviceRow {
  return {
    ...row,
    lastSeenAt: row.lastSeenAt.toISOString(),
    revokedAt: row.revokedAt?.toISOString() ?? null,
  };
}
