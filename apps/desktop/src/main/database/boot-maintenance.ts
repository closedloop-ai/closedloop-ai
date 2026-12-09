import { repairPollutedRepoFullNames } from "../enrichment/repo-fullname-repair.js";
import { repairStrandedComponentTombstones } from "../packs/component-tombstone-repair.js";
import { backfillActivityMetrics } from "./activity-metrics.js";
import { healSweptAgentEndedAt } from "./agent-ended-at-heal.js";
import { requeueBackfilledAuthoritativeCosts } from "./authoritative-cost-resync-heal.js";
import { healUnknownBillingModes } from "./billing-mode-heal.js";
import { convergeLegacyRevisionBindings } from "./component-invocation-revision-rebind.js";
import { drainOwedRevisionRebinds } from "./component-revision-rebind-owed.js";
import { requeueTruncatedComponentUsage } from "./component-usage-resync-heal.js";
import { healFallbackCostSourceStamps } from "./cost-source-provenance-heal.js";
import type { DesktopPrisma } from "./prisma-client.js";
import {
  backfillSessionAnalytics,
  backfillSessionTurnBuckets,
  recomputeHeadlessSessionAnalytics,
  recomputeHeadlessTurnBuckets,
  recomputeImportedAgentTurnAnalytics,
  recomputeLegacyMessageAgentTurnBuckets,
  recomputeLegacySessionAnalyticsCost,
} from "./session-analytics-maintenance.js";
import { healStrandedSubagents } from "./stranded-subagent-heal.js";
import { runCostRollupHealPasses } from "./token-cost-maintenance.js";

export function startBootMaintenance(
  prisma: DesktopPrisma,
  log: (message: string) => void
): Promise<void> {
  return backfillSessionAnalytics(prisma, log)
    .catch(() => undefined)
    .then(() => runCostRollupHealPasses(prisma, log))
    .catch(() => undefined)
    .then(() => healFallbackCostSourceStamps(prisma, log))
    .catch(() => undefined)
    .then(() => recomputeHeadlessSessionAnalytics(prisma, log))
    .catch(() => undefined)
    .then(() => recomputeImportedAgentTurnAnalytics(prisma, log))
    .catch(() => undefined)
    .then(() => recomputeLegacySessionAnalyticsCost(prisma, log))
    .catch(() => undefined)
    .then(() => healUnknownBillingModes(prisma, log))
    .catch(() => undefined)
    .then(() => backfillSessionTurnBuckets(prisma, log))
    .catch(() => undefined)
    .then(() => recomputeHeadlessTurnBuckets(prisma, log))
    .catch(() => undefined)
    .then(() => recomputeLegacyMessageAgentTurnBuckets(prisma, log))
    .catch(() => undefined)
    .then(() => repairPollutedRepoFullNames(prisma, log))
    .catch(() => undefined)
    .then(() => backfillActivityMetrics(prisma, log))
    .catch(() => undefined)
    .then(() => repairStrandedComponentTombstones(prisma, log))
    .catch(() => undefined)
    .then(() => healSweptAgentEndedAt(prisma, new Date().toISOString(), log))
    .catch(() => undefined)
    .then(() => healStrandedSubagents(prisma, new Date().toISOString(), log))
    .catch(() => undefined)
    .then(() => requeueTruncatedComponentUsage(prisma, log))
    .catch(() => undefined)
    .then(() => requeueBackfilledAuthoritativeCosts(prisma, log))
    .catch(() => undefined)
    .then(() =>
      convergeLegacyRevisionBindings(prisma, new Date().toISOString(), log)
    )
    .catch(() => undefined)
    .then(() => drainOwedRevisionRebinds(prisma, new Date().toISOString(), log))
    .then(() => undefined)
    .catch(() => undefined);
}
