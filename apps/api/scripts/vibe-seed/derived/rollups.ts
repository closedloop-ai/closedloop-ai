import { withDb } from "@repo/database";
import {
  runSearchDocumentBackfill,
  toSearchBackfillClient,
} from "@repo/database/scripts/backfill-search-documents";
import { refreshBranchAnalyticsRollupBatch } from "@/app/branches/branch-analytics-rollup";
import type { VibeSeedContext } from "../stage";

const MAX_ROLLUP_BATCHES = 50;

const SEARCH_BACKFILL_TX_OPTIONS = {
  timeout: 15 * 60 * 1000,
  maxWait: 30 * 1000,
} as const;

export async function refreshBranchAnalyticsRollups(
  context: VibeSeedContext
): Promise<void> {
  let upserted = 0;
  const asOf = new Date();
  for (let batch = 1; batch <= MAX_ROLLUP_BATCHES; batch += 1) {
    const summary = await refreshBranchAnalyticsRollupBatch({
      organizationId: context.organizationId,
      now: asOf,
    });
    upserted += summary.upsertedRows;
    if (summary.complete) {
      context.log(
        `branch analytics rollup complete after ${batch} batch(es): ${upserted} row(s) upserted`
      );
      return;
    }
  }
  throw new Error(
    `branch analytics rollup still incomplete after ${MAX_ROLLUP_BATCHES} batches`
  );
}

export async function backfillSearchDocuments(
  context: VibeSeedContext
): Promise<void> {
  const counts = await withDb.tx(
    (tx) => runSearchDocumentBackfill(toSearchBackfillClient(tx)),
    SEARCH_BACKFILL_TX_OPTIONS
  );
  context.log(`search backfill wrote ${counts.total} projection row(s)`);
}
