import type { CategoryBucket } from "@closedloop-ai/loops-api/insights";
import {
  SPEND_OUTCOME_LABELS_WITH_RUNNING,
  SPEND_OUTCOME_ORDER_WITH_RUNNING,
  SpendOutcome,
} from "@closedloop-ai/loops-api/insights";
import type { DesktopPrisma } from "./prisma-client.js";

type OutcomeSpendRow = { outcome: string; value: number };

/**
 * USD spend for the window, split by the originating session's lifecycle
 * outcome.
 *
 * Computed locally rather than left absent so the desktop Labs toggle is honest
 * OFFLINE: without it, opting in on a signed-out desktop produced only empty
 * tiles even when local sessions had both spend and outcome data (codex, #4282).
 * It shares the Agents section's spend basis — `token_usage` over the same
 * window predicate as the model breakdown — so the two local charts describe the
 * same dollars, exactly as they do in the cloud.
 *
 * `ends_with_error` is NOT a terminality signal: the live hook and the import
 * writer both stamp a non-null 0/1 on ACTIVE rows. Terminality is therefore
 * decided by `ended_at`, so a running session's spend never receives an "ended"
 * verdict it has not reached.
 *
 * @param scopeSql the shared `FROM token_usage … WHERE <session date column>
 *   BETWEEN $1 AND $2` fragment, so this read cannot drift from the sibling
 *   spend queries' scope. ISS-10604 made the COLUMN the caller's choice
 *   (`currentWindowSpendScopeSql(range.dateWindowField)`), which is exactly why
 *   the fragment is passed in rather than rebuilt here.
 * @param allocate the shared largest-remainder USD allocator, injected so the
 *   buckets conserve the period total using the same routine as every other
 *   local money breakdown.
 */
export async function computeLocalSpendByOutcome(
  prisma: DesktopPrisma,
  scopeSql: string,
  startIso: string,
  endIso: string,
  allocate: (values: Readonly<Record<string, number>>) => Record<string, number>
): Promise<CategoryBucket[]> {
  const rows = await prisma.read((reader) =>
    reader.$queryRawUnsafe<OutcomeSpendRow[]>(
      `SELECT scoped.outcome AS outcome,
            COALESCE(SUM(scoped.cost), 0) AS value
     FROM (
       SELECT CASE
                WHEN s.ended_at IS NULL THEN '${SpendOutcome.Running}'
                WHEN s.ends_with_error = 1 THEN '${SpendOutcome.Errored}'
                WHEN s.ends_with_error = 0 THEN '${SpendOutcome.Clean}'
                ELSE '${SpendOutcome.Unknown}'
              END AS outcome,
              t.cost_usd_estimated AS cost
       ${scopeSql}
     ) scoped
     GROUP BY scoped.outcome`,
      startIso,
      endIso
    )
  );

  const allocated = allocate(
    Object.fromEntries(
      SPEND_OUTCOME_ORDER_WITH_RUNNING.map((outcome) => [
        outcome,
        Number(rows.find((row) => row.outcome === outcome)?.value ?? 0),
      ])
    )
  );
  return SPEND_OUTCOME_ORDER_WITH_RUNNING.map((outcome) => ({
    key: outcome,
    label: SPEND_OUTCOME_LABELS_WITH_RUNNING[outcome],
    value: allocated[outcome] ?? 0,
  }));
}
