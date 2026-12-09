import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import {
  drainStoredValues,
  type StoredValueDrainSummary,
} from "@/app/stored-values/drain";
import {
  logDrainRun,
  logDrainStart,
  readStoredValueBacklog,
} from "@/app/stored-values/drain-log";
import { validateCronSecret } from "@/lib/auth/cron-secret";
import { scheduleLogFlush } from "@/lib/route-utils";

const LOG_PREFIX = "[drain-stored-values]";

export function createDrainStoredValuesCronHandler(
  options: { budgetMs?: number } = {}
) {
  const budgetMs = options.budgetMs ?? DRAIN_STORED_VALUES_BUDGET_MS;
  return async (request: Request): Promise<Response> => {
    const denied = validateCronSecret(request, LOG_PREFIX);
    if (denied) {
      return denied;
    }
    logDrainStart({ budgetMs });
    await log.flush();
    let summary: StoredValueDrainSummary | null = null;
    try {
      summary = await drainStoredValues({
        budgetMs,
      });
    } catch (error) {
      log.error(`${LOG_PREFIX} drain failed`, { error: parseError(error) });
    }
    try {
      logDrainRun(await readStoredValueBacklog(), {
        ...summary,
        failed: summary === null,
      });
    } catch (error) {
      logDrainRun(null, { ...summary, failed: true });
      log.error(`${LOG_PREFIX} backlog read failed`, {
        error: parseError(error),
      });
    }
    scheduleLogFlush();
    return summary
      ? Response.json({ ok: true, summary })
      : Response.json({ ok: false }, { status: HTTP_INTERNAL_ERROR });
  };
}

export const DRAIN_STORED_VALUES_BUDGET_MS = 240_000;
const HTTP_INTERNAL_ERROR = 500;
