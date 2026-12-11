import { DocSyncRequestKind } from "@repo/database";
import { DocSyncDrainOutcome, type DocSyncDrainSummary } from "./drain-outcome";
import {
  claimDueDocSyncRequests,
  type DocSyncRequestClaim,
  releaseDocSyncRequestClaims,
} from "./request-queue";

export type DocSyncRequestDrains<K extends DocSyncRequestKind> = {
  [P in K]: (claim: DocSyncRequestClaim<P>) => Promise<DocSyncDrainOutcome>;
};

export async function drainDueDocSyncRequests<
  K extends DocSyncRequestKind,
>(input: {
  deadline: number;
  drains: DocSyncRequestDrains<K>;
  now?: () => number;
}): Promise<DocSyncDrainSummary> {
  const now = input.now ?? Date.now;
  const kinds = Object.values(DocSyncRequestKind).filter((kind): kind is K =>
    Object.hasOwn(input.drains, kind)
  );
  const summary: DocSyncDrainSummary = {
    [DocSyncDrainOutcome.Drained]: 0,
    [DocSyncDrainOutcome.Rescheduled]: 0,
    [DocSyncDrainOutcome.Abandoned]: 0,
    [DocSyncDrainOutcome.StaleClaim]: 0,
    truncated: false,
  };
  while (now() < input.deadline) {
    const claims = await claimDueDocSyncRequests(DOC_SYNC_CRON_CLAIM_BATCH, {
      kinds,
    });
    if (claims.length === 0) {
      return summary;
    }
    for (const [index, claim] of claims.entries()) {
      if (now() >= input.deadline) {
        await releaseDocSyncRequestClaims(claims.slice(index));
        summary.truncated = true;
        return summary;
      }
      summary[await drainClaim(input.drains, claim.kind, claim)] += 1;
    }
  }
  summary.truncated = true;
  return summary;
}

function drainClaim<K extends DocSyncRequestKind>(
  drains: DocSyncRequestDrains<K>,
  kind: K,
  claim: DocSyncRequestClaim<K>
): Promise<DocSyncDrainOutcome> {
  return drains[kind](claim);
}

const DOC_SYNC_CRON_CLAIM_BATCH = 5;
