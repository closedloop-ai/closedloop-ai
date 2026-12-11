import type { Result } from "@repo/api/src/types/result";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { waitUntil } from "@vercel/functions";

export function scheduleNotificationWrite(
  organizationId: string,
  write: () => Promise<Result<void>>
): void {
  const task = Promise.resolve()
    .then(write)
    .then((result) => {
      if (!result.ok) {
        log.error("notification_write_failed", {
          organizationId,
          code: result.error,
        });
      }
    })
    .catch((error: unknown) => {
      log.error("notification_write_failed", {
        organizationId,
        error: parseError(error),
      });
    });
  try {
    waitUntil(task);
  } catch (error) {
    log.error("notification_write_schedule_failed", {
      organizationId,
      error: parseError(error),
    });
  }
}
