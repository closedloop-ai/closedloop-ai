import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { validateCronSecret } from "@/lib/auth/cron-secret";
import { scheduleLogFlush } from "@/lib/route-utils";
import { retryParkedAllocations } from "./service";

const LOG_PREFIX = "[retry-parked-allocations]";
const HTTP_INTERNAL_ERROR = 500;

/**
 * ISS-14326 AC-8: GET /cron/retry-parked-allocations — re-attempts one session
 * the refresh run parked, with a budget no refresh run can offer.
 */
export function createRetryParkedAllocationsCronHandler() {
  return async (request: Request): Promise<Response> => {
    const startedAt = Date.now();
    const denied = validateCronSecret(request, LOG_PREFIX);
    if (denied) {
      return denied;
    }
    try {
      log.info(`${LOG_PREFIX} retry starting`);
      await log.flush();
      const summary = await retryParkedAllocations({ startedAt });

      log.info(`${LOG_PREFIX} retry complete`, summary);
      scheduleLogFlush();
      return Response.json({ ok: true, summary });
    } catch (error) {
      log.error(`${LOG_PREFIX} retry failed`, { error: parseError(error) });
      scheduleLogFlush();
      return Response.json({ ok: false }, { status: HTTP_INTERNAL_ERROR });
    }
  };
}
