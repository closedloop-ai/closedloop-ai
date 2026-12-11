import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { validateCronSecret } from "@/lib/auth/cron-secret";
import { scheduleLogFlush, scheduleLogFlushAfter } from "@/lib/route-utils";
import { buildCorrelationId, notifySlack } from "@/lib/slack-notifier";
import { buildDegradedAlertMessage } from "./failure-reason";
import {
  PENSERO_BACKFILL_MODE_VALUES,
  PenseroBackfillMode,
  parsePenseroBackfillMode,
} from "./mode";
import {
  formatSweepSummary,
  formatValidationSummary,
  sweepPenseroDeliveryBackfill,
  validatePenseroDeliveryBackfill,
} from "./service";

const ROUTE_TAG = "[backfill-pensero-delivery]";
const SLACK_ROUTE = "backfill-pensero-delivery";
const SLACK_ALERT_TITLE = "Pensero delivery backfill degraded";

export const maxDuration = 300;

export const GET = async (request: Request): Promise<Response> => {
  const denied = validateCronSecret(request, ROUTE_TAG);
  if (denied) {
    return denied;
  }

  const mode = parsePenseroBackfillMode(
    new URL(request.url).searchParams.get("mode")
  );
  if (mode === null) {
    return new Response(
      `mode must be one of: ${PENSERO_BACKFILL_MODE_VALUES}`,
      { status: 400 }
    );
  }

  try {
    if (mode === PenseroBackfillMode.Validate) {
      const summary = await validatePenseroDeliveryBackfill({
        now: new Date(),
      });
      const formatted = formatValidationSummary(summary);

      log.info(`${ROUTE_TAG} validation complete`, summary);
      scheduleLogFlush();
      return new Response(`OK: ${formatted}`, { status: 200 });
    }

    const summary = await sweepPenseroDeliveryBackfill({ now: new Date() });
    const formatted = formatSweepSummary(summary);

    log.info(`${ROUTE_TAG} sweep complete`, summary);
    scheduleLogFlush();

    if (summary.degraded) {
      scheduleLogFlushAfter(
        notifySlack({
          route: SLACK_ROUTE,
          title: SLACK_ALERT_TITLE,
          message: buildDegradedAlertMessage(
            summary.dayFailureSummary,
            formatted
          ),
          correlationId: buildCorrelationId(),
        }).catch(() => {})
      );
    }

    return new Response(`OK: ${formatted}`, { status: 200 });
  } catch (error) {
    const message = parseError(error);
    log.error(`${ROUTE_TAG} sweep failed`, { error: message });
    scheduleLogFlushAfter(
      notifySlack({
        route: SLACK_ROUTE,
        title: SLACK_ALERT_TITLE,
        message: `Pensero delivery backfill sweep failed: ${message}`,
        correlationId: buildCorrelationId(),
      }).catch(() => {})
    );

    return new Response("backfill-pensero-delivery failed", { status: 500 });
  }
};
