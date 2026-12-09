import type { SyncedAgentSession } from "@repo/api/src/types/agent-session";
import {
  OperationEvidenceOutcome,
  OperationSource,
} from "@repo/api/src/types/attribution-evidence";
import {
  IMPLEMENTATION_JOIN_EXTRACTOR_VERSION,
  type OperationClaim,
  OperationClaimSource,
  type SessionOperationEvidence,
} from "@repo/api/src/types/operation-claims";
import { Prisma } from "@repo/database";
import { claimRequestAnchors } from "@repo/lib/attribution/allocation-inputs";
import { ATTRIBUTION_POLICY_VERSION } from "@repo/lib/attribution/classify-operation";
import { classifyReconciledClaim } from "@repo/lib/attribution/classify-reconciled-claim";
import { isImplementationJoinClaim } from "@repo/lib/attribution/implementation-requests";
import { FINGERPRINT_WINDOW_MS } from "@repo/lib/attribution/receipt-outcome";
import {
  claimedReceiptIds,
  type ReceiptCandidate,
  type ReconciledClaim,
  reconcileOperationClaims,
} from "@repo/lib/attribution/reconcile-operation-claims";
import { releasedReceiptUpdate } from "@/lib/operation-receipts/receipt-binding-update";
import type { AgentSessionUpsertTx } from "../records";
import { recordSessionAllocationInvalidation } from "./allocation-invalidation-sink";
import {
  CORROBORATED_ROWS,
  EvidencePartKind,
  isPartCurrent,
  loadKeptReceiptIds,
  type ParsedEvidence,
  rewrittenRows,
  type SessionScope,
  syncedEvidencePart,
  unwrittenRows,
  writeLaterPageSnapshot,
} from "./persist-operation-evidence-pages";
import {
  loadHeldElsewhere,
  readSessionIdentity,
  settleSyncedClaimsWithRivals,
} from "./receipt-holders";
import {
  resolveClaimTargets,
  type TargetResolver,
} from "./resolve-claim-targets";

type PersistInput = {
  organizationId: string;
  agentSessionId: string;
  evidence: ParsedEvidence | undefined;
  laterPage?: ParsedEvidence | undefined;
  chunk?: SyncedAgentSession["chunk"];
  fresh: boolean;
};

export type PersistedOperationEvidence = {
  snapshotWritten: boolean;
  bindingChangedSessionIds: string[];
};

const NOTHING_PERSISTED: PersistedOperationEvidence = {
  snapshotWritten: false,
  bindingChangedSessionIds: [],
};

export async function persistSessionOperationEvidence(
  tx: AgentSessionUpsertTx,
  input: PersistInput
): Promise<PersistedOperationEvidence> {
  const { organizationId, agentSessionId } = input;
  const scope = { organizationId, agentSessionId };
  const part = syncedEvidencePart({
    evidence: input.evidence,
    laterPage: input.laterPage,
    chunk: input.chunk,
  });
  if (!(part && input.fresh)) {
    return NOTHING_PERSISTED;
  }
  const { evidence } = part;
  if (
    await isPartCurrent(tx, scope, part, () =>
      isStoredSnapshotCurrent(tx, input, evidence)
    )
  ) {
    return NOTHING_PERSISTED;
  }
  const claims = evidence.claims.filter(
    (claim) => !isImplementationJoinClaim(claim)
  );
  const rewritten = rewrittenRows(part);
  const { principalUserId, reconciled } = await reconcileSessionClaims(
    tx,
    scope,
    claims,
    rewritten
  );
  const targets = await resolveClaimTargets(tx, organizationId, claims);
  const displaced = await releaseDisplacedReceipts(
    tx,
    organizationId,
    reconciled
  );
  const { settled, touchedSessionIds } = await settleSyncedClaimsWithRivals(
    tx,
    { organizationId, agentSessionId },
    principalUserId,
    reconciled
  );
  const corroborated = await loadCorroborations(tx, input);
  const rows = settled.map((entry) =>
    withCorroboration(
      toEvidenceRow(entry, {
        organizationId,
        agentSessionId,
        extractorVersion: evidence.extractorVersion,
        digest: evidence.digest,
        targets,
      }),
      corroborated.get(entry.rowKey)
    )
  );
  await replaceSessionEvidenceRows(
    tx,
    scope,
    { source: { not: OperationSource.Repository }, ...rewritten },
    rows
  );
  const unwritten = unwrittenRows(part);
  if (unwritten) {
    await tx.agentSessionOperationEvidence.deleteMany({
      where: { ...scope, ...unwritten },
    });
  }
  if (part.kind === EvidencePartKind.LaterPage) {
    await writeLaterPageSnapshot(tx, scope, evidence);
  } else {
    await writeSnapshot(tx, scope, evidence);
  }
  await recordSessionAllocationInvalidation({
    organizationId,
    sessionIds: [agentSessionId, ...displaced, ...touchedSessionIds],
  });
  return {
    snapshotWritten: true,
    bindingChangedSessionIds: [
      ...new Set([...displaced, ...touchedSessionIds]),
    ].filter((id) => id !== agentSessionId),
  };
}

export async function replaceSessionEvidenceRows(
  tx: AgentSessionUpsertTx,
  scope: SessionScope,
  rewritten: Prisma.AgentSessionOperationEvidenceWhereInput,
  rows: Prisma.AgentSessionOperationEvidenceCreateManyInput[]
): Promise<void> {
  await tx.agentSessionOperationEvidence.deleteMany({
    where: { ...scope, ...rewritten },
  });
  await tx.agentSessionOperationEvidence.createMany({ data: rows });
}

async function writeSnapshot(
  tx: AgentSessionUpsertTx,
  scope: SessionScope,
  evidence: ParsedEvidence
): Promise<void> {
  const { organizationId, agentSessionId } = scope;
  const snapshot = {
    organizationId,
    digest: evidence.digest,
    extractorVersion: evidence.extractorVersion,
    coverage: evidence.coverage,
    unparsedClaims: evidence.unparsedClaims ?? 0,
    repositoryActivity: repositoryActivity(evidence),
    linksSyncedDigest: null,
  };
  await tx.agentSessionOperationEvidenceSnapshot.upsert({
    where: { agentSessionId, organizationId },
    create: { agentSessionId, ...snapshot },
    update: snapshot,
    select: { agentSessionId: true },
  });
}

function repositoryActivity(
  evidence: SessionOperationEvidence
): Prisma.InputJsonValue | typeof Prisma.DbNull {
  return evidence.extractorVersion >= IMPLEMENTATION_JOIN_EXTRACTOR_VERSION
    ? evidence.claims.filter(isImplementationJoinClaim)
    : Prisma.DbNull;
}

async function loadReceiptCandidates(
  tx: AgentSessionUpsertTx,
  input: {
    organizationId: string;
    principalUserId: string;
    claims: readonly OperationClaim[];
  }
): Promise<ReceiptCandidate[]> {
  const callIds = uniqueValues(input.claims, (claim) => claim.providerCallId);
  const fingerprints = uniqueValues(
    input.claims,
    (claim) => claim.requestFingerprint
  );
  const receiptIds = [...new Set(input.claims.flatMap(claimedReceiptIds))];
  const fingerprintSpan = fingerprintWindowSpan(input.claims);
  const or: Prisma.ArtifactOperationReceiptWhereInput[] = [
    ...(callIds.length > 0 ? [{ clientCallId: { in: callIds } }] : []),
    ...(receiptIds.length > 0 ? [{ id: { in: receiptIds } }] : []),
    ...(fingerprints.length > 0 && fingerprintSpan
      ? [
          {
            requestFingerprint: { in: fingerprints },
            requestedAt: { gte: fingerprintSpan.from, lte: fingerprintSpan.to },
          },
        ]
      : []),
  ];
  if (or.length === 0) {
    return [];
  }
  return await tx.artifactOperationReceipt.findMany({
    where: {
      organizationId: input.organizationId,
      principalUserId: input.principalUserId,
      OR: or,
    },
    orderBy: [{ requestedAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      operationKind: true,
      outcome: true,
      clientCallId: true,
      requestFingerprint: true,
      requestedAt: true,
      committedAt: true,
      targetArtifactId: true,
      createdArtifactId: true,
      versionNumber: true,
      changedFields: true,
      contentDigestBefore: true,
      contentDigestAfter: true,
    },
  });
}

export async function releaseDisplacedReceipts(
  tx: AgentSessionUpsertTx,
  organizationId: string,
  reconciled: readonly ReconciledClaim[]
): Promise<string[]> {
  const groups = new Map<
    string,
    { outcome: OperationEvidenceOutcome; receiptId: string; ids: string[] }
  >();
  for (const { displaced } of reconciled) {
    if (displaced) {
      const key =
        displaced.outcome === OperationEvidenceOutcome.Ambiguous
          ? `${displaced.outcome}:${displaced.receiptId}`
          : displaced.outcome;
      const group = groups.get(key) ?? {
        outcome: displaced.outcome,
        receiptId: displaced.receiptId,
        ids: [],
      };
      group.ids.push(displaced.evidenceId);
      groups.set(key, group);
    }
  }
  for (const { outcome, receiptId, ids } of groups.values()) {
    await tx.agentSessionOperationEvidence.updateMany({
      where: { organizationId, id: { in: ids } },
      data: releasedReceiptUpdate(outcome, receiptId, { heldReceipt: true }),
    });
  }
  const sessions = [
    ...new Set(
      reconciled.flatMap(({ displaced }) => displaced?.agentSessionId ?? [])
    ),
  ];
  if (sessions.length > 0) {
    await tx.agentSessionOperationEvidenceSnapshot.updateMany({
      where: { organizationId, agentSessionId: { in: sessions } },
      data: { linksSyncedDigest: null },
    });
  }
  return sessions;
}

type RowContext = {
  organizationId: string;
  agentSessionId: string;
  extractorVersion: number;
  digest: string | null;
  targets: TargetResolver;
};

export function toEvidenceRow(
  entry: ReconciledClaim,
  context: RowContext
): Prisma.AgentSessionOperationEvidenceCreateManyInput {
  const { claim, receipt } = entry;
  const observed = context.targets.observed(claim);
  const { operationKind, targetArtifactId, ...classification } =
    classifyReconciledClaim(entry, observed.artifactId);
  return {
    organizationId: context.organizationId,
    agentSessionId: context.agentSessionId,
    claimKey: entry.rowKey,
    receiptId: receipt?.id ?? null,
    contestedReceiptId: entry.contestedReceiptId ?? null,
    targetArtifactId,
    observedTarget: observed.text,
    relationshipKind: classification.kind,
    outcome: entry.outcome,
    operationKind,
    source: evidenceSource(claim),
    unresolvedReason: classification.unresolvedReason ?? null,
    agentId: claim.agentId ?? null,
    invokedAt: toDate(claim.invokedAt),
    effectiveAt: receipt?.committedAt ?? null,
    changedFields: receipt?.changedFields ?? [],
    versionNumber: receipt?.versionNumber ?? null,
    providerCallId: claim.providerCallId ?? null,
    requestFingerprint: claim.requestFingerprint ?? null,
    anchors: {
      ...(claim.toolName ? { toolName: claim.toolName } : {}),
      ...(claim.providerCallId
        ? { providerToolUseId: claim.providerCallId }
        : {}),
      ...(claim.resultAt ? { resultAt: claim.resultAt } : {}),
      ...claimRequestAnchors(claim),
    },
    extractorVersion: context.extractorVersion,
    policyVersion: ATTRIBUTION_POLICY_VERSION,
    snapshotDigest: context.digest,
  };
}

function evidenceSource(claim: OperationClaim): OperationSource {
  switch (claim.source) {
    case OperationClaimSource.Shell:
      return OperationSource.Shell;
    case OperationClaimSource.ClosedloopMcp:
      return OperationSource.Mcp;
    default:
      return OperationSource.TranscriptOnly;
  }
}

function uniqueValues(
  claims: readonly OperationClaim[],
  read: (claim: OperationClaim) => string | undefined
): string[] {
  return [...new Set(claims.flatMap((claim) => read(claim) ?? []))];
}

function toDate(value: string | undefined): Date | null {
  if (!value) {
    return null;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

async function isStoredSnapshotCurrent(
  tx: AgentSessionUpsertTx,
  input: { organizationId: string; agentSessionId: string },
  evidence: SessionOperationEvidence & { unparsedClaims?: number }
): Promise<boolean> {
  const stored = await tx.agentSessionOperationEvidenceSnapshot.findUnique({
    where: {
      agentSessionId: input.agentSessionId,
      organizationId: input.organizationId,
    },
    select: { digest: true, unparsedClaims: true, linksSyncedDigest: true },
  });
  if (
    stored?.digest !== evidence.digest ||
    stored.linksSyncedDigest !== stored.digest ||
    (evidence.unparsedClaims ?? 0) < stored.unparsedClaims
  ) {
    return false;
  }
  const awaiting = await tx.agentSessionOperationEvidence.findFirst({
    where: {
      organizationId: input.organizationId,
      agentSessionId: input.agentSessionId,
      outcome: OperationEvidenceOutcome.AwaitingReceipt,
    },
    select: { id: true },
  });
  return awaiting === null;
}

const CORROBORATION_SELECT = {
  claimKey: true,
  source: true,
  targetArtifactId: true,
  outcome: true,
  relationshipKind: true,
  unresolvedReason: true,
  effectiveAt: true,
  versionNumber: true,
  changedFields: true,
  policyVersion: true,
} as const;

type Corroboration = Prisma.AgentSessionOperationEvidenceGetPayload<{
  select: typeof CORROBORATION_SELECT;
}>;

async function loadCorroborations(
  tx: AgentSessionUpsertTx,
  input: { organizationId: string; agentSessionId: string }
): Promise<Map<string, Corroboration>> {
  const rows = await tx.agentSessionOperationEvidence.findMany({
    where: {
      organizationId: input.organizationId,
      agentSessionId: input.agentSessionId,
      ...CORROBORATED_ROWS,
    },
    select: CORROBORATION_SELECT,
  });
  return new Map(rows.map((row) => [row.claimKey, row]));
}

function withCorroboration(
  row: Prisma.AgentSessionOperationEvidenceCreateManyInput,
  prior: Corroboration | undefined
): Prisma.AgentSessionOperationEvidenceCreateManyInput {
  if (
    prior?.source !== OperationSource.HistoricalRecord &&
    prior?.outcome === OperationEvidenceOutcome.MissingResult
  ) {
    return row.receiptId === null &&
      row.outcome === OperationEvidenceOutcome.AwaitingReceipt
      ? {
          ...row,
          outcome: prior.outcome,
          relationshipKind: prior.relationshipKind,
          unresolvedReason: prior.unresolvedReason,
          policyVersion: prior.policyVersion,
        }
      : row;
  }
  if (
    !prior ||
    row.receiptId !== null ||
    row.outcome === OperationEvidenceOutcome.DuplicateInLineage ||
    row.outcome === OperationEvidenceOutcome.Ambiguous ||
    row.targetArtifactId !== prior.targetArtifactId
  ) {
    return row;
  }
  return {
    ...row,
    source: OperationSource.HistoricalRecord,
    outcome: prior.outcome,
    relationshipKind: prior.relationshipKind,
    unresolvedReason: prior.unresolvedReason,
    effectiveAt: prior.effectiveAt,
    versionNumber: prior.versionNumber,
    changedFields: prior.changedFields,
    policyVersion: prior.policyVersion,
  };
}

function fingerprintWindowSpan(
  claims: readonly OperationClaim[]
): { from: Date; to: Date } | null {
  let from = Number.POSITIVE_INFINITY;
  let to = Number.NEGATIVE_INFINITY;
  for (const claim of claims) {
    const start = Date.parse(claim.invokedAt ?? "");
    const end = Date.parse(claim.resultAt ?? claim.invokedAt ?? "");
    if (
      claim.requestFingerprint &&
      Number.isFinite(start) &&
      Number.isFinite(end)
    ) {
      from = Math.min(from, start);
      to = Math.max(to, end + FINGERPRINT_WINDOW_MS);
    }
  }
  return Number.isFinite(from)
    ? { from: new Date(from), to: new Date(to) }
    : null;
}

export async function reconcileSessionClaims(
  tx: AgentSessionUpsertTx,
  scope: SessionScope,
  claims: readonly OperationClaim[],
  rewritten: Prisma.AgentSessionOperationEvidenceWhereInput | undefined
): Promise<{ principalUserId: string | null; reconciled: ReconciledClaim[] }> {
  const { organizationId, agentSessionId } = scope;
  const owner = await tx.artifact.findFirst({
    where: { id: agentSessionId, organizationId },
    select: { createdById: true },
  });
  const candidates = owner?.createdById
    ? await loadReceiptCandidates(tx, {
        organizationId,
        principalUserId: owner.createdById,
        claims,
      })
    : [];
  const kept = await loadKeptReceiptIds(
    tx,
    scope,
    rewritten,
    candidates.map((receipt) => receipt.id)
  );
  const receipts = candidates.filter((receipt) => !kept.has(receipt.id));
  const heldElsewhere = await loadHeldElsewhere(
    tx,
    { organizationId, agentSessionId },
    owner?.createdById ?? null,
    receipts
  );
  const identity =
    heldElsewhere.size > 0
      ? await readSessionIdentity(tx, agentSessionId)
      : null;
  const reconciled = reconcileOperationClaims({
    claims,
    receipts,
    heldElsewhere,
    sessionStartedAt: identity?.sessionStartedAt ?? null,
  });
  return { principalUserId: owner?.createdById ?? null, reconciled };
}
