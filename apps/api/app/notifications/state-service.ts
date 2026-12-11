import {
  type NotificationBulkState,
  NotificationStateField,
} from "@repo/api/src/types/notification-api";
import { Result, Status } from "@repo/api/src/types/result";
import { Prisma, withDb } from "@repo/database";
import { InboxChangeKind } from "@repo/realtime-contract/signals";
import { emitInboxChanged } from "./inbox-signal";
import { type NotificationScope, notificationPredicate } from "./query";

export const notificationStateService = {
  remove(
    scope: NotificationScope,
    id: string
  ): Promise<Result<{ changed: number }>> {
    return withDb.tx(async (tx) => {
      const { count } = await tx.notification.deleteMany({
        where: {
          id,
          organizationId: scope.organizationId,
          recipientId: scope.userId,
        },
      });
      if (count === 0) {
        return Result.err(Status.NotFound);
      }
      await emitInboxChanged(tx, {
        organizationId: scope.organizationId,
        recipientId: scope.userId,
        notificationId: id,
        change: InboxChangeKind.State,
      });
      return Result.ok({ changed: count });
    });
  },
  mutate(
    scope: NotificationScope,
    input: NotificationBulkState
  ): Promise<Result<{ changed: number }>> {
    return withDb.tx(
      async (tx) => {
        const column = stateColumns[input.field];
        const target =
          "ids" in input.target
            ? Prisma.sql`n.organization_id = ${scope.organizationId}::uuid AND n.recipient_id = ${scope.userId}::uuid AND n.id IN (${Prisma.join(input.target.ids.map((id) => Prisma.sql`${id}::uuid`))})`
            : notificationPredicate(scope, input.target.filters);
        const readThrough =
          input.field === NotificationStateField.Read && input.value
            ? Prisma.sql`, read_through_at = n.last_activity_at`
            : Prisma.empty;
        const rows = await tx.$queryRaw<
          { id: string | null; changed: number }[]
        >(
          Prisma.sql`WITH changed AS (UPDATE notifications n SET ${column} = ${input.value ? new Date() : null}${readThrough} WHERE ${target} AND ${column} IS ${input.value ? Prisma.sql`NULL` : Prisma.sql`NOT NULL`} RETURNING n.id) SELECT min(id::text) AS id, count(*)::int AS changed FROM changed`
        );
        const first = rows[0];
        if (first?.id) {
          await emitInboxChanged(tx, {
            organizationId: scope.organizationId,
            recipientId: scope.userId,
            notificationId: first.id,
            change: InboxChangeKind.State,
          });
        }
        return Result.ok({ changed: first?.changed ?? 0 });
      },
      { timeout: 15_000 }
    );
  },
};

const stateColumns = {
  [NotificationStateField.Read]: Prisma.sql`read_at`,
  [NotificationStateField.Archived]: Prisma.sql`archived_at`,
  [NotificationStateField.Bookmarked]: Prisma.sql`bookmarked_at`,
};
