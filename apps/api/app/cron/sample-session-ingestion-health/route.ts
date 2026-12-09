import { log } from "@repo/observability/log";
import { validateCronSecret } from "@/lib/auth/cron-secret";
import { scheduleLogFlush, scheduleLogFlushAfter } from "@/lib/route-utils";
import { buildCorrelationId, notifySlack } from "@/lib/slack-notifier";
import { sampleSessionIngestionHealth } from "./service";
import { sampleSessionFleetCounts } from "./service/fleet-counts";

const ROUTE_TAG = "[sample-session-ingestion-health]";
const SLACK_ROUTE = "sample-session-ingestion-health";
const SLACK_ALERT_TITLE = "Session ingestion health check failure";
const FLEET_SLACK_ALERT_TITLE = "Session fleet count failure";

export const GET = async (request: Request): Promise<Response> => {
  const denied = validateCronSecret(request, ROUTE_TAG);
  if (denied) {
    return denied;
  }

  try {
    const summary = await sampleSessionIngestionHealth(new Date());

    log.info(`${ROUTE_TAG} sampling complete`, summary);
    await sampleFleetCountsOrAlert();
    scheduleLogFlush();

    return new Response(
      `OK: orgs=${summary.orgsWithIngestHistory} active=${summary.activeOrgCount} stalled=${summary.stalledOrgCount} quiet=${summary.quietOrgCount} dormant=${summary.dormantOrgCount} fleetPresent=${summary.fleetPresentOrgCount} platformQuiet=${summary.platformQuiet} neverIngestedTargets=${summary.neverIngestedTargetCount} samples=${summary.stalenessSamplesEmitted}`,
      { status: 200 }
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log.error(`${ROUTE_TAG} sampling failed`, { error: message });
    scheduleLogFlushAfter(
      notifySlack({
        route: SLACK_ROUTE,
        title: SLACK_ALERT_TITLE,
        message: `Session ingestion health sampling failed: ${message}`,
        correlationId: buildCorrelationId(),
      }).catch(() => {})
    );
    await sampleFleetCountsOrAlert();
    scheduleLogFlush();

    return new Response("sample-session-ingestion-health failed", {
      status: 500,
    });
  }
};

async function sampleFleetCountsOrAlert(): Promise<void> {
  try {
    const fleetCounts = await sampleSessionFleetCounts();
    log.info(`${ROUTE_TAG} fleet counts sampled`, fleetCounts);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log.error(`${ROUTE_TAG} fleet count failed`, { error: message });
    scheduleLogFlushAfter(
      notifySlack({
        route: SLACK_ROUTE,
        title: FLEET_SLACK_ALERT_TITLE,
        message: `Session fleet count sampling failed: ${message}`,
        correlationId: buildCorrelationId(),
      }).catch(() => {})
    );
  }
}
