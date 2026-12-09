import {
  LEGACY_SESSION_SYNC_CHUNK_BUDGET,
  type SyncedAgentSession,
} from "@repo/api/src/types/agent-session";
import {
  AttributionRelationshipKind,
  OperationEvidenceOutcome,
  OperationSource,
} from "@repo/api/src/types/attribution-evidence";
import {
  OperationClaimSource,
  type SessionOperationEvidence,
} from "@repo/api/src/types/operation-claims";
import { operationClaimSchema } from "@repo/api/src/types/operation-claims-schema";
import type { Prisma } from "@repo/database";
import { isImplementationJoinClaim } from "@repo/lib/attribution/implementation-requests";
import { z } from "zod";
import { isRealSequencePosition } from "../artifact-links/session-pr-link-merge";
import type { AgentSessionUpsertTx } from "../records";

export const EvidencePartKind = {
  Whole: "whole",
  FirstPage: "firstPage",
  LaterPage: "laterPage",
} as const;
export type EvidencePartKind =
  (typeof EvidencePartKind)[keyof typeof EvidencePartKind];

export type ParsedEvidence = SessionOperationEvidence & {
  unparsedClaims?: number;
};

export type EvidencePart = { kind: EvidencePartKind; evidence: ParsedEvidence };

export type SessionScope = { organizationId: string; agentSessionId: string };

export const CORROBORATED_ROWS = {
  OR: [
    { source: OperationSource.HistoricalRecord },
    { outcome: OperationEvidenceOutcome.MissingResult, receiptId: null },
  ],
} satisfies Prisma.AgentSessionOperationEvidenceWhereInput;

export function syncedEvidencePart(input: {
  evidence: ParsedEvidence | undefined;
  laterPage: ParsedEvidence | undefined;
  chunk: SyncedAgentSession["chunk"];
}): EvidencePart | null {
  const { chunk, laterPage } = input;
  if (
    laterPage?.page &&
    laterPage.page.index > 0 &&
    isRealSequencePosition(chunk) &&
    chunk.index > 0 &&
    (chunk.index < LEGACY_SESSION_SYNC_CHUNK_BUDGET ||
      chunk.operationEvidencePages === true)
  ) {
    return { kind: EvidencePartKind.LaterPage, evidence: laterPage };
  }
  if (!input.evidence) {
    return null;
  }
  return {
    kind:
      input.evidence.page?.index === 0 && isRealSequencePosition(chunk)
        ? EvidencePartKind.FirstPage
        : EvidencePartKind.Whole,
    evidence: input.evidence,
  };
}

export function rewrittenRows(
  part: EvidencePart
): Prisma.AgentSessionOperationEvidenceWhereInput | undefined {
  const incomplete = part.evidence.coverage.claimsDroppedByCap > 0;
  if (part.kind === EvidencePartKind.Whole && !incomplete) {
    return;
  }
  const claimKeys = part.evidence.claims.map((claim) => claim.claimKey);
  const shellRows = part.evidence.claims
    .filter((claim) => claim.source === OperationClaimSource.Shell)
    .map((claim) => ({ claimKey: { startsWith: `${claim.claimKey}#` } }));
  if (part.kind !== EvidencePartKind.LaterPage) {
    const keep =
      part.kind === EvidencePartKind.FirstPage ? [CORROBORATED_ROWS] : [];
    return {
      OR: [
        { claimKey: { in: claimKeys } },
        ...shellRows,
        { NOT: { OR: [...keep, ...(incomplete ? [PROVEN_CREATION] : [])] } },
      ],
    };
  }
  return { OR: [{ claimKey: { in: claimKeys } }, ...shellRows] };
}

export async function loadKeptReceiptIds(
  tx: AgentSessionUpsertTx,
  scope: SessionScope,
  rewritten: Prisma.AgentSessionOperationEvidenceWhereInput | undefined,
  receiptIds: readonly string[]
): Promise<Set<string>> {
  if (!rewritten || receiptIds.length === 0) {
    return new Set();
  }
  const rows = await tx.agentSessionOperationEvidence.findMany({
    where: {
      ...scope,
      source: { not: OperationSource.Repository },
      NOT: rewritten,
      OR: [
        { receiptId: { in: [...receiptIds] } },
        { contestedReceiptId: { in: [...receiptIds] } },
      ],
    },
    select: { receiptId: true, contestedReceiptId: true },
  });
  return new Set(
    rows.flatMap((row) => [
      ...(row.receiptId ? [row.receiptId] : []),
      ...(row.contestedReceiptId ? [row.contestedReceiptId] : []),
    ])
  );
}

export async function isPartCurrent(
  tx: AgentSessionUpsertTx,
  scope: SessionScope,
  part: EvidencePart,
  isStoredSnapshotCurrent: () => Promise<boolean>
): Promise<boolean> {
  if (part.kind === EvidencePartKind.LaterPage) {
    const stored = await tx.agentSessionOperationEvidenceSnapshot.findUnique({
      where: scope,
      select: { digest: true, repositoryActivity: true },
    });
    if (stored?.digest !== part.evidence.digest) {
      return true;
    }
    return (
      areJoinsStored(stored.repositoryActivity, part.evidence) &&
      (await isStoredSnapshotCurrent()) &&
      (await isPageWritten(tx, scope, part))
    );
  }
  if (!(await isStoredSnapshotCurrent())) {
    return false;
  }
  if (part.kind === EvidencePartKind.Whole) {
    return true;
  }
  const otherSnapshot = await tx.agentSessionOperationEvidence.findFirst({
    where: {
      ...scope,
      ...writtenForAnotherSnapshot(part.evidence.digest),
      ...(part.evidence.coverage.claimsDroppedByCap > 0
        ? { NOT: PROVEN_CREATION }
        : {}),
    },
    select: { id: true },
  });
  return otherSnapshot === null;
}

export async function writeLaterPageSnapshot(
  tx: AgentSessionUpsertTx,
  scope: SessionScope,
  evidence: ParsedEvidence
): Promise<void> {
  const joins = evidence.claims.filter(isImplementationJoinClaim);
  const stored =
    joins.length > 0
      ? await tx.agentSessionOperationEvidenceSnapshot.findUnique({
          where: scope,
          select: { repositoryActivity: true },
        })
      : null;
  await tx.agentSessionOperationEvidenceSnapshot.updateMany({
    where: scope,
    data: {
      coverage: evidence.coverage,
      ...(joins.length > 0
        ? {
            repositoryActivity: mergedJoins(
              stored?.repositoryActivity ?? null,
              joins
            ),
          }
        : {}),
      linksSyncedDigest: null,
    },
  });
}

export function unwrittenRows(
  part: EvidencePart
): Prisma.AgentSessionOperationEvidenceWhereInput | undefined {
  const page = part.evidence.page;
  if (
    part.kind !== EvidencePartKind.LaterPage ||
    !page ||
    page.index !== page.total - 1
  ) {
    return;
  }
  return {
    ...writtenForAnotherSnapshot(part.evidence.digest),
    ...(part.evidence.coverage.claimsDroppedByCap > 0
      ? { NOT: PROVEN_CREATION }
      : {}),
  };
}

async function isPageWritten(
  tx: AgentSessionUpsertTx,
  scope: SessionScope,
  part: EvidencePart
): Promise<boolean> {
  const claimKeys = part.evidence.claims
    .filter((claim) => !isImplementationJoinClaim(claim))
    .map((claim) => claim.claimKey);
  if (claimKeys.length === 0) {
    return true;
  }
  const rows = await tx.agentSessionOperationEvidence.findMany({
    where: {
      ...scope,
      ...rewrittenRows(part),
      snapshotDigest: part.evidence.digest,
    },
    select: { claimKey: true },
  });
  const pageKeys = new Set(claimKeys);
  const written = new Set(
    rows.map(({ claimKey }) =>
      pageKeys.has(claimKey)
        ? claimKey
        : claimKey.slice(0, claimKey.lastIndexOf("#"))
    )
  );
  return claimKeys.every((claimKey) => written.has(claimKey));
}

function writtenForAnotherSnapshot(
  digest: string
): Prisma.AgentSessionOperationEvidenceWhereInput {
  return {
    source: { not: OperationSource.Repository },
    OR: [{ snapshotDigest: null }, { snapshotDigest: { not: digest } }],
  };
}

const storedJoinsSchema = z.array(z.unknown());

function mergedJoins(
  stored: unknown,
  joins: SessionOperationEvidence["claims"]
): Prisma.InputJsonValue {
  const keys = new Set(joins.map((claim) => claim.claimKey));
  const kept = storedJoins(stored).filter((claim) => !keys.has(claim.claimKey));
  return [...kept, ...joins];
}

function areJoinsStored(stored: unknown, evidence: ParsedEvidence): boolean {
  const keys = new Set(storedJoins(stored).map((claim) => claim.claimKey));
  return evidence.claims
    .filter(isImplementationJoinClaim)
    .every((claim) => keys.has(claim.claimKey));
}

function storedJoins(stored: unknown): SessionOperationEvidence["claims"] {
  return (storedJoinsSchema.safeParse(stored).data ?? []).flatMap((value) => {
    const parsed = operationClaimSchema.safeParse(value);
    return parsed.success ? [parsed.data] : [];
  });
}

const PROVEN_CREATION = {
  relationshipKind: AttributionRelationshipKind.Creation,
  outcome: OperationEvidenceOutcome.Committed,
  receiptId: { not: null },
} satisfies Prisma.AgentSessionOperationEvidenceWhereInput;
