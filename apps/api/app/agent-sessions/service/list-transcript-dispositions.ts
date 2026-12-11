import { TranscriptDisposition } from "@repo/api/src/types/transcript-disposition-constants";
import type { SessionTranscriptVerdict } from "@repo/api/src/types/transcript-terminal-skip-disposition";
import { withDb } from "@repo/database";
import { LINK_BRANCH_QUERY_CHUNK_SIZE } from "@/lib/session-pr-links-chunking";
import {
  deriveTranscriptVerdict,
  deriveTranscriptVerdictsBySession,
  MAIN_FILE_KEY,
  missingMainSummary,
  sessionTranscriptGroupKey,
  sessionTranscriptIdentitiesWhere,
  toTranscriptAvailabilitySummary,
} from "../transcript-availability";
import {
  archiveCopyGroupHint,
  readTranscriptCopyRows,
} from "../transcript-copy-read";
import type { AgentSessionListRecord } from "./records";

type TranscriptListSession = Pick<
  AgentSessionListRecord,
  | "artifactId"
  | "canonicalCopyId"
  | "computeTarget"
  | "externalSessionId"
  | "mergedLastActivityAt"
>;

/**
 * PRD-536 G1 (Phase 3): load + fold the per-session transcript verdict (the
 * disposition, and — since ISS-9884 — the terminal skip reason that produced
 * it) for a Sessions LIST page in one batched query. Filters
 * `SessionTranscript` by the page's exact
 * `(computeTargetId, externalSessionId)` session identities within the org —
 * the same identity the detail enrichment reads — then groups and folds the
 * result. When copies are present, use the same archive selection as detail.
 *
 * The WHERE is a set of composite identity predicates rather than a bare
 * `externalSessionId IN (...)` so Postgres can use the
 * `(computeTargetId, externalSessionId, fileKey)` unique index and the scan is
 * bounded by the page's identities, not the org's entire transcript history
 * (codex P2): with only an `organizationId` index available, a bare
 * `externalSessionId IN (...)` for an org with many archived transcript rows can
 * force a large per-org scan on every list response even when the flag is off.
 * Returns an empty map when the page is empty so callers skip the query.
 * `computeTargetId` is part of the group key AND the identity predicate so a rare
 * cross-target `externalSessionId` collision still folds to the right session.
 *
 * ISS-4621 list↔detail parity: a REQUESTED session that returned zero
 * `SessionTranscript` rows is synthesized as `syncing`, NOT omitted. A session
 * always expects a `main` transcript (PRD AC6), so the detail path already
 * synthesizes a `missing` main → `syncing` → `pending` for the zero-row case; if
 * the list path instead omitted the key, `reconcileCloudSyncState(undefined)`
 * would stamp `synced` and the same zero-row session would read `synced` in the
 * list but `pending` on detail. Folding zero-row requested identities to
 * `syncing` here makes both producers agree. (A session genuinely not expected to
 * have a transcript would need a `neverExpected` signal, which no cloud producer
 * emits today — every cloud session expects a main file.)
 */
export async function loadListTranscriptVerdicts(
  organizationId: string,
  items: readonly TranscriptListSession[]
): Promise<Map<string, SessionTranscriptVerdict>> {
  if (items.some((item) => archiveCopyGroupHint(item) !== null)) {
    return readListCopyVerdicts(organizationId, items);
  }
  const identityByKey = new Map<
    string,
    { computeTargetId: string; externalSessionId: string }
  >();
  for (const item of items) {
    const identity = listTranscriptIdentity(item);
    identityByKey.set(sessionTranscriptGroupKey(identity), identity);
  }
  if (identityByKey.size === 0) {
    return new Map();
  }
  const rows = await withDb((db) =>
    db.sessionTranscript.findMany({
      where: sessionTranscriptIdentitiesWhere(organizationId, [
        ...identityByKey.values(),
      ]),
      select: {
        fileKey: true,
        uploadStatus: true,
        uploadedAt: true,
        lastObservedAt: true,
        permanentFailureReason: true,
        computeTargetId: true,
        externalSessionId: true,
      },
    })
  );
  const verdictByKey = deriveTranscriptVerdictsBySession(rows);

  for (const key of identityByKey.keys()) {
    if (!verdictByKey.has(key)) {
      verdictByKey.set(key, {
        disposition: TranscriptDisposition.Syncing,
        reason: null,
      });
    }
  }
  return verdictByKey;
}

async function readListCopyVerdicts(
  organizationId: string,
  items: readonly TranscriptListSession[]
): Promise<Map<string, SessionTranscriptVerdict>> {
  const verdicts = new Map<string, SessionTranscriptVerdict>();
  for (
    let offset = 0;
    offset < items.length;
    offset += LINK_BRANCH_QUERY_CHUNK_SIZE
  ) {
    const chunk = items.slice(offset, offset + LINK_BRANCH_QUERY_CHUNK_SIZE);
    const groups = chunk.map((item) => ({
      artifactId: item.artifactId,
      canonicalId: archiveCopyGroupHint(item),
    }));
    const rows = await readTranscriptCopyRows(
      organizationId,
      groups,
      MAIN_FILE_KEY
    );
    for (const item of chunk) {
      const main = rows.get(item.artifactId)?.[0];
      verdicts.set(
        sessionTranscriptGroupKey(listTranscriptIdentity(item)),
        deriveTranscriptVerdict([
          main ? toTranscriptAvailabilitySummary(main) : missingMainSummary(),
        ])
      );
    }
  }
  return verdicts;
}

function listTranscriptIdentity(item: TranscriptListSession) {
  return {
    computeTargetId: item.computeTarget.id,
    externalSessionId: item.externalSessionId,
  };
}
