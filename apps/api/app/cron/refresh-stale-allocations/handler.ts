import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { validateCronSecret } from "@/lib/auth/cron-secret";
import { scheduleLogFlush } from "@/lib/route-utils";
import { refreshStaleAllocations } from "./service";

const LOG_PREFIX = "[refresh-stale-allocations]";

export function createRefreshStaleAllocationsCronHandler(
  options: { maxSessions?: number } = {}
) {
  const maxSessions =
    options.maxSessions ?? REFRESH_STALE_ALLOCATIONS_MAX_SESSIONS;
  return async (request: Request): Promise<Response> => {
    const startedAt = Date.now();
    const denied = validateCronSecret(request, LOG_PREFIX);
    if (denied) {
      return denied;
    }
    try {
      log.info(`${LOG_PREFIX} refresh starting`, { maxSessions });
      await log.flush();
      const summary = await refreshStaleAllocations(maxSessions, {
        startedAt,
      });

      if (summary.failedOrganizations > 0) {
        log.warn(
          `${LOG_PREFIX} refresh finished with failed organizations`,
          summary
        );
      } else {
        log.info(`${LOG_PREFIX} refresh complete`, summary);
      }
      scheduleLogFlush();
      return Response.json({ ok: true, summary });
    } catch (error) {
      log.error(`${LOG_PREFIX} refresh failed`, { error: parseError(error) });
      scheduleLogFlush();
      return Response.json({ ok: false }, { status: HTTP_INTERNAL_ERROR });
    }
  };
}

/**
 * ISS-13513 AC-3: the per-run ceiling on sessions attempted, stored or
 * refused, kept at the route level so changing it is a one-line edit here
 * rather than a hunt through the runner. It also bounds the SELECTION, which
 * reads this many rows plus one (ISS-14393). 200 is deliberately conservative — ISS-13131 recomputed with no
 * ceiling and took the volume's read IOPS (ISS-13461) — and ISS-13514's
 * measurement is what should set the real number.
 */
export const REFRESH_STALE_ALLOCATIONS_MAX_SESSIONS = 200;
const HTTP_INTERNAL_ERROR = 500;
