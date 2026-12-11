import { withDb } from "@repo/database";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";

export type SharedFlagDecision = {
  value: boolean;
  decidedAt: number;
};

export type SharedFlagDecisionStore = {
  read(flagKey: string, viewerKey: string): Promise<SharedFlagDecision | null>;
  publish(
    flagKey: string,
    viewerKey: string,
    decision: SharedFlagDecision
  ): Promise<void>;
};

export const FEATURE_FLAG_DECISION_STORE_UNAVAILABLE_LOG_KEY =
  "feature_flag_decision_store_unavailable";

export const FEATURE_FLAG_DECISION_RETENTION_MS = 86_400_000;

export type FeatureFlagDecisionSweepResult = {
  deleted: number;
  cutoff: string;
};

export function createFeatureFlagDecisionStore(): SharedFlagDecisionStore {
  return {
    async read(flagKey, viewerKey) {
      try {
        const row = await withDb((db) =>
          db.featureFlagDecision.findUnique({
            where: { flagKey_viewerKey: { flagKey, viewerKey } },
            select: { value: true, decidedAt: true },
          })
        );
        if (!row) {
          return null;
        }
        return { value: row.value, decidedAt: row.decidedAt.getTime() };
      } catch (error) {
        log.error(FEATURE_FLAG_DECISION_STORE_UNAVAILABLE_LOG_KEY, {
          flagKey,
          operation: "read",
          error: parseError(error),
        });
        return null;
      }
    },

    async publish(flagKey, viewerKey, decision) {
      try {
        await withDb(
          (db) =>
            db.$executeRaw`
            INSERT INTO feature_flag_decisions
              (flag_key, viewer_key, value, decided_at, updated_at)
            VALUES (
              ${flagKey},
              ${viewerKey},
              ${decision.value},
              ${new Date(decision.decidedAt)},
              NOW()
            )
            ON CONFLICT (flag_key, viewer_key) DO UPDATE
              SET value = EXCLUDED.value,
                  decided_at = EXCLUDED.decided_at,
                  updated_at = NOW()
              WHERE feature_flag_decisions.decided_at <= EXCLUDED.decided_at
          `
        );
      } catch (error) {
        log.error(FEATURE_FLAG_DECISION_STORE_UNAVAILABLE_LOG_KEY, {
          flagKey,
          operation: "publish",
          error: parseError(error),
        });
      }
    },
  };
}

export async function sweepExpiredFeatureFlagDecisions(
  now: number = Date.now()
): Promise<FeatureFlagDecisionSweepResult> {
  const cutoff = new Date(now - FEATURE_FLAG_DECISION_RETENTION_MS);
  const { count } = await withDb((db) =>
    db.featureFlagDecision.deleteMany({ where: { decidedAt: { lt: cutoff } } })
  );
  return { deleted: count, cutoff: cutoff.toISOString() };
}

export async function purgeFeatureFlagDecisions(
  flagKey: string
): Promise<number> {
  const { count } = await withDb((db) =>
    db.featureFlagDecision.deleteMany({ where: { flagKey } })
  );
  return count;
}
