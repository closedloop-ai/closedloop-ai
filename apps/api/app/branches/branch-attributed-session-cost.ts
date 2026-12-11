import "server-only";

import {
  type SessionCostAggregate,
  sessionCostAggregateOf,
} from "@repo/api/src/types/session-cost-aggregate";
import { Prisma } from "@repo/database";
import { log } from "@repo/observability/log";
import {
  InvalidCostEvidenceReason,
  reportInvalidCostEvidence,
} from "@/app/documents/document-cost-coverage";
import { readScopedCostCensus } from "@/app/documents/document-cost-scoped-statement";

/**
 * ISS-14615: the Branches list's Attributed session cost — the stored shares
 * of the canonical cloud allocation ledger whose recipient is a branch in the
 * query's whole filtered cohort, summed over the request's UTC spend days.
 * "Reuse the stored-share predicate read from ISS-13559. Extend it for
 * branches", so this is that census ({@link readScopedCostCensus}) over the
 * branch cohort instead of a second share read: one unknown rule, one coverage
 * rule, on every surface the card renders.
 *
 * `branchIds` is the cohort this request's own server read matched, never a
 * client-supplied id list, so the population is the list's predicate
 * whatever the page has loaded. The range bounds which spend days contribute,
 * independently of the list's Last active membership predicate the cohort
 * already applied.
 *
 * Its own failure domain: a failed read, or a session crossing
 * organizations, omits the figure (the card's unavailable state) rather than
 * failing the analytics response that carries every other card.
 */
export async function readBranchAttributedSessionCost(
  organizationId: string,
  branchIds: readonly string[],
  window: { startDate?: Date; endDate?: Date }
): Promise<SessionCostAggregate | undefined> {
  try {
    const { summary, foreignWriterCount, foreignPointerCount } =
      await readScopedCostCensus(
        organizationId,
        Prisma.sql`SELECT unnest(${[...branchIds]}::uuid[]) AS id`,
        {
          ...(window.startDate
            ? { startDate: window.startDate.toISOString() }
            : {}),
          ...(window.endDate ? { endDate: window.endDate.toISOString() } : {}),
        }
      );
    if (foreignWriterCount > 0 || foreignPointerCount > 0) {
      reportForeign(organizationId, foreignWriterCount, foreignPointerCount);
      return undefined;
    }
    return sessionCostAggregateOf({
      populationCount: summary.coverage.documentCount,
      measuredCount: summary.coverage.measuredDocumentCount,
      measuredTotalUsd: summary.total ?? summary.measuredSubsetTotal ?? 0,
    });
  } catch (error) {
    log.error("Branches attributed session cost failed", {
      organizationId,
      branchCount: branchIds.length,
      error: error instanceof Error ? error.message : String(error),
    });
    return undefined;
  }
}

function reportForeign(
  organizationId: string,
  foreignWriterCount: number,
  foreignPointerCount: number
) {
  if (foreignWriterCount > 0) {
    reportInvalidCostEvidence(organizationId, {
      reason: InvalidCostEvidenceReason.ForeignOrganizationWriter,
      foreignRecordCount: foreignWriterCount,
    });
  }
  if (foreignPointerCount > 0) {
    reportInvalidCostEvidence(organizationId, {
      reason: InvalidCostEvidenceReason.ForeignOrganizationCopyPointer,
      foreignRecordCount: foreignPointerCount,
    });
  }
}
