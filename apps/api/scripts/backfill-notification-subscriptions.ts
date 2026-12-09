import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { withDb } from "@repo/database";
import { notificationService } from "../app/notifications/service";

export async function backfillNotificationSubscriptions(
  organizationId?: string
): Promise<{ completed: number }> {
  const summary = { completed: 0 };
  let cursor: string | undefined;
  while (true) {
    const organizations = await withDb((db) =>
      db.organization.findMany({
        where: organizationId ? { id: organizationId } : {},
        select: { id: true },
        orderBy: { id: "asc" },
        take: 100,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      })
    );
    if (organizations.length === 0) {
      return summary;
    }
    for (const organization of organizations) {
      const result = await notificationService.backfillOwnerSubscriptions(
        organization.id
      );
      if (!result.ok) {
        throw new Error(
          `Notification subscription backfill failed for organization ${organization.id}: ${result.error}`
        );
      }
      summary.completed += 1;
    }
    cursor = organizations.at(-1)?.id;
  }
}

const isDirectRun =
  process.argv[1] &&
  import.meta.url ===
    pathToFileURL(realpathSync(resolve(process.argv[1]))).href;
if (isDirectRun) {
  backfillNotificationSubscriptions(process.argv[2])
    .then((summary) => {
      console.info("[backfill-notification-subscriptions] completed:", summary);
    })
    .catch((error) => {
      console.error("[backfill-notification-subscriptions] failed:", error);
      process.exitCode = 1;
    });
}
