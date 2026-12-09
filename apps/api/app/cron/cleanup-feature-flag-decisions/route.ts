import { log } from "@repo/observability/log";
import { validateCronSecret } from "@/lib/auth/cron-secret";
import { sweepExpiredFeatureFlagDecisions } from "@/lib/feature-flag-decision-store";
import { scheduleLogFlush } from "@/lib/route-utils";

export const GET = async (request: Request): Promise<Response> => {
  const denied = validateCronSecret(
    request,
    "[cleanup-feature-flag-decisions]"
  );
  if (denied) {
    return denied;
  }

  try {
    const result = await sweepExpiredFeatureFlagDecisions();

    log.info(
      `[cleanup-feature-flag-decisions] deleted ${result.deleted} decision(s) evaluated before ${result.cutoff}`,
      { deleted: result.deleted, cutoff: result.cutoff }
    );
    scheduleLogFlush();

    return new Response(
      `OK: deleted ${result.deleted} decision(s) evaluated before ${result.cutoff}`,
      { status: 200 }
    );
  } catch (error) {
    log.error("[cleanup-feature-flag-decisions] sweep failed", { error });
    scheduleLogFlush();

    return new Response("ERROR: feature-flag decision retention sweep failed", {
      status: 500,
    });
  }
};
