import {
  OperationEvidenceOutcome,
  OperationKind,
  OperationSource,
  UnresolvedReason,
} from "@repo/api/src/types/attribution-evidence";
import { RECEIPTED_OPERATION_KINDS } from "@repo/api/src/types/closedloop-operation-semantics";
import type { Prisma } from "@repo/database";
import {
  ATTRIBUTION_POLICY_VERSION,
  classifyOperation,
} from "@repo/lib/attribution/classify-operation";
import { resolveReceiptClaimants } from "@repo/lib/attribution/receipt-claimants";
import {
  FINGERPRINT_WINDOW_MS,
  receiptKindMatchesClaim,
  storedOperationKind,
} from "@repo/lib/attribution/receipt-outcome";
import type { ReceiptHolder } from "@repo/lib/attribution/reconcile-operation-claims";
import {
  receiptBindingUpdate,
  releasedReceiptUpdate,
} from "@/lib/operation-receipts/receipt-binding-update";
import type { AgentSessionUpsertTx } from "../records";
import { recordSessionAllocationInvalidation } from "./allocation-invalidation-sink";
import {
  applyClaimantResolution,
  claimWindowEnd,
  holderClaimant,
  loadHeldElsewhere,
  loadRivalClaims,
  readSessionIdentity,
  rivalsFor,
  type SessionRuleIdentity,
  type SettledClaimant,
} from "./receipt-holders";

export type SessionBackfillResult = {
  noRetainedProof: boolean;
  bound: number;
  corroborated: number;
  reclassified: number;
  finalized: number;
  bindingChangedSessionIds: string[];
};

const BACKFILLED_SOURCES = [
  OperationSource.Mcp,
  OperationSource.HistoricalRecord,
  OperationSource.Shell,
] as const;

const AWAITING_RECEIPT_FINALIZE_MS = 24 * 60 * 60 * 1000;

const VERSIONED_KINDS: ReadonlySet<string> = new Set([
  OperationKind.Create,
  OperationKind.CreateVersion,
]);
const UNBINDABLE_OUTCOMES: ReadonlySet<string> = new Set([
  OperationEvidenceOutcome.DuplicateInLineage,
  OperationEvidenceOutcome.Ambiguous,
]);

type EvidenceRow = Prisma.AgentSessionOperationEvidenceGetPayload<{
  select: typeof EVIDENCE_SELECT;
}>;

const EVIDENCE_SELECT = {
  id: true,
  organizationId: true,
  receiptId: true,
  operationKind: true,
  outcome: true,
  source: true,
  unresolvedReason: true,
  providerCallId: true,
  requestFingerprint: true,
  invokedAt: true,
  anchors: true,
  targetArtifactId: true,
  observedTarget: true,
  versionNumber: true,
  policyVersion: true,
} as const;

const RECEIPT_SELECT = {
  id: true,
  operationKind: true,
  outcome: true,
  clientCallId: true,
  requestFingerprint: true,
  requestedAt: true,
  targetArtifactId: true,
  createdArtifactId: true,
  committedAt: true,
  changedFields: true,
  versionNumber: true,
  contentDigestBefore: true,
  contentDigestAfter: true,
} as const;

export async function backfillSessionEvidence(
  tx: AgentSessionUpsertTx,
  session: { organizationId: string; agentSessionId: string },
  now: Date = new Date()
): Promise<SessionBackfillResult> {
  const result: SessionBackfillResult = {
    noRetainedProof: false,
    bound: 0,
    corroborated: 0,
    reclassified: 0,
    finalized: 0,
    bindingChangedSessionIds: [],
  };
  const [snapshot, artifact] = await Promise.all([
    tx.agentSessionOperationEvidenceSnapshot.findFirst({
      where: {
        agentSessionId: session.agentSessionId,
        organizationId: session.organizationId,
      },
      select: { agentSessionId: true },
    }),
    tx.artifact.findFirst({
      where: {
        id: session.agentSessionId,
        organizationId: session.organizationId,
      },
      select: { createdById: true },
    }),
  ]);
  if (!snapshot) {
    return { ...result, noRetainedProof: true };
  }
  const owner = artifact?.createdById;
  if (!owner) {
    return result;
  }
  const rows = await tx.agentSessionOperationEvidence.findMany({
    where: {
      organizationId: session.organizationId,
      agentSessionId: session.agentSessionId,
      source: { in: [...BACKFILLED_SOURCES] },
    },
    orderBy: [{ invokedAt: "asc" }, { id: "asc" }],
    select: EVIDENCE_SELECT,
  });
  const changed = new Set<string>();
  result.bound = await bindReceipts(tx, session, owner, rows, changed);
  changed.delete(session.agentSessionId);
  result.bindingChangedSessionIds = [...changed];
  result.corroborated = await corroborateVersions(
    tx,
    session.organizationId,
    owner,
    rows
  );
  result.reclassified = await reclassifyBound(tx, session.organizationId, rows);
  result.finalized = await finalizeUnreceipted(tx, session, rows, now);
  if (changedAnyEvidence(result)) {
    await recordSessionAllocationInvalidation({
      organizationId: session.organizationId,
      sessionIds: [session.agentSessionId, ...changed],
    });
  }
  return result;
}

async function finalizeUnreceipted(
  tx: AgentSessionUpsertTx,
  session: { organizationId: string; agentSessionId: string },
  rows: readonly EvidenceRow[],
  now: Date
): Promise<number> {
  const cutoff = now.getTime() - AWAITING_RECEIPT_FINALIZE_MS;
  const stale = rows.filter(
    (row) =>
      row.receiptId === null &&
      row.outcome === OperationEvidenceOutcome.AwaitingReceipt &&
      row.invokedAt !== null &&
      row.invokedAt.getTime() < cutoff
  );
  if (stale.length === 0) {
    return 0;
  }
  const classification = classifyOperation({
    operationKind: OperationKind.Unsupported,
    outcome: OperationEvidenceOutcome.MissingResult,
    targetMatched: true,
  });
  const { count } = await tx.agentSessionOperationEvidence.updateMany({
    where: {
      organizationId: session.organizationId,
      agentSessionId: session.agentSessionId,
      id: { in: stale.map((row) => row.id) },
      outcome: OperationEvidenceOutcome.AwaitingReceipt,
      receiptId: null,
    },
    data: {
      outcome: OperationEvidenceOutcome.MissingResult,
      relationshipKind: classification.kind,
      unresolvedReason: classification.unresolvedReason ?? null,
      policyVersion: ATTRIBUTION_POLICY_VERSION,
    },
  });
  return count;
}

function isBindable(row: EvidenceRow): boolean {
  return (
    row.receiptId === null &&
    row.source === OperationSource.Mcp &&
    RECEIPTED_OPERATION_KINDS.has(storedOperationKind(row.operationKind)) &&
    !UNBINDABLE_OUTCOMES.has(row.outcome) &&
    row.unresolvedReason !== UnresolvedReason.AmbiguousToolId
  );
}

async function bindReceipts(
  tx: AgentSessionUpsertTx,
  session: { organizationId: string; agentSessionId: string },
  owner: string,
  rows: EvidenceRow[],
  changed: Set<string>
): Promise<number> {
  const { organizationId } = session;
  const bindable = rows.filter(isBindable);
  const callIds = bindable.flatMap((row) => row.providerCallId ?? []);
  const fingerprints = bindable.flatMap((row) => row.requestFingerprint ?? []);
  if (callIds.length === 0 && fingerprints.length === 0) {
    return 0;
  }
  const starts = bindable.flatMap((row) => row.invokedAt?.getTime() ?? []);
  const ends = bindable
    .map((row) => claimWindowEnd(row) + FINGERPRINT_WINDOW_MS)
    .filter((end) => Number.isFinite(end));
  const fingerprintArm =
    fingerprints.length > 0 && starts.length > 0 && ends.length > 0
      ? [
          {
            requestFingerprint: { in: fingerprints },
            requestedAt: {
              gte: new Date(Math.min(...starts)),
              lte: new Date(Math.max(...ends)),
            },
          },
        ]
      : [];
  const receipts = await tx.artifactOperationReceipt.findMany({
    where: {
      organizationId,
      principalUserId: owner,
      OR: [{ clientCallId: { in: callIds } }, ...fingerprintArm],
    },
    orderBy: [{ requestedAt: "asc" }, { id: "asc" }],
    select: RECEIPT_SELECT,
  });
  const receiptIds = receipts.map((receipt) => receipt.id);
  const [holders, heldElsewhere, rivals, own] = await Promise.all([
    tx.agentSessionOperationEvidence.findMany({
      where: {
        organizationId,
        OR: [
          { receiptId: { in: receiptIds } },
          { contestedReceiptId: { in: receiptIds } },
        ],
      },
      select: { receiptId: true, contestedReceiptId: true },
    }),
    loadHeldElsewhere(tx, session, owner, receipts),
    loadRivalClaims(tx, session, owner, { callIds, fingerprints }),
    readSessionIdentity(tx, session.agentSessionId),
  ]);
  if (!own) {
    return 0;
  }
  const held = new Set(
    holders.flatMap((row) => row.receiptId ?? row.contestedReceiptId ?? [])
  );
  let bound = 0;
  for (const row of bindable) {
    const free = receipts.filter(
      (receipt) =>
        (!held.has(receipt.id) ||
          isSettleable(heldElsewhere.get(receipt.id))) &&
        receiptKindMatchesClaim(receipt.operationKind, row.operationKind)
    );
    const [receipt, ...more] = candidatesFor(row, free);
    if (!receipt || more.length > 0) {
      continue;
    }
    const outcome = await settleRow(tx, {
      row,
      own: { ...own, agentSessionId: session.agentSessionId },
      receipt,
      holder: heldElsewhere.get(receipt.id),
      rivals: rivalsFor(rivals, row, receipt),
      changed,
    });
    if (outcome !== RowSettlement.Unsettled) {
      held.add(receipt.id);
      heldElsewhere.delete(receipt.id);
    }
    if (
      outcome === RowSettlement.Bound ||
      outcome === RowSettlement.BoundElsewhere
    ) {
      bound += 1;
    }
  }
  return bound;
}

const RowSettlement = {
  Bound: "bound",
  BoundElsewhere: "boundElsewhere",
  Yielded: "yielded",
  Unsettled: "unsettled",
} as const;
type RowSettlement = (typeof RowSettlement)[keyof typeof RowSettlement];

async function settleRow(
  tx: AgentSessionUpsertTx,
  input: {
    row: EvidenceRow;
    own: SessionRuleIdentity & { agentSessionId: string };
    receipt: ReceiptRow;
    holder: ReceiptHolder | undefined;
    rivals: SettledClaimant[];
    changed: Set<string>;
  }
): Promise<RowSettlement> {
  const { row, own, receipt, changed } = input;
  let holder = input.holder;
  if (holder?.otherOwner) {
    changed.add(holder.agentSessionId);
    await tx.agentSessionOperationEvidence.updateMany({
      where: { organizationId: row.organizationId, id: holder.evidenceId },
      data: releasedReceiptUpdate(
        OperationEvidenceOutcome.AwaitingReceipt,
        receipt.id,
        { heldReceipt: true }
      ),
    });
    holder = undefined;
  }
  const self: SettledClaimant = {
    evidenceId: row.id,
    agentSessionId: own.agentSessionId,
    session: own,
    invokedAt: row.invokedAt,
    sessionStartedAt: own.sessionStartedAt,
    byIdentity:
      row.providerCallId !== null &&
      row.providerCallId === receipt.clientCallId,
    heldReceipt: false,
  };
  const resolution = resolveReceiptClaimants([
    self,
    ...(holder ? [holderClaimant(holder)] : []),
    ...input.rivals,
  ]);
  if (!resolution) {
    return RowSettlement.Unsettled;
  }
  for (const sessionId of await applyClaimantResolution(
    tx,
    row.organizationId,
    receipt,
    resolution
  )) {
    changed.add(sessionId);
  }
  if (resolution.holder === self) {
    Object.assign(row, receiptBindingUpdate(receipt));
    return RowSettlement.Bound;
  }
  Object.assign(row, {
    outcome: resolution.contested.includes(self)
      ? OperationEvidenceOutcome.Ambiguous
      : OperationEvidenceOutcome.DuplicateInLineage,
  });
  return resolution.holder && !resolution.holder.heldReceipt
    ? RowSettlement.BoundElsewhere
    : RowSettlement.Yielded;
}

function candidatesFor(
  row: EvidenceRow,
  free: readonly ReceiptRow[]
): ReceiptRow[] {
  const byCallId = free.filter(
    (receipt) =>
      row.providerCallId !== null && receipt.clientCallId === row.providerCallId
  );
  if (byCallId.length > 0) {
    return byCallId;
  }
  const end = claimWindowEnd(row);
  return free.filter(
    (receipt) =>
      row.requestFingerprint !== null &&
      receipt.requestFingerprint === row.requestFingerprint &&
      row.invokedAt !== null &&
      receipt.requestedAt >= row.invokedAt &&
      !Number.isNaN(end) &&
      receipt.requestedAt.getTime() <= end + FINGERPRINT_WINDOW_MS
  );
}

function isSettleable(holder: ReceiptHolder | undefined): boolean {
  return holder !== undefined && !holder.tied;
}

type ReceiptRow = Prisma.ArtifactOperationReceiptGetPayload<{
  select: typeof RECEIPT_SELECT;
}>;

async function corroborateVersions(
  tx: AgentSessionUpsertTx,
  organizationId: string,
  owner: string,
  rows: EvidenceRow[]
): Promise<number> {
  const open = rows.filter(
    (row) =>
      row.receiptId === null &&
      !UNBINDABLE_OUTCOMES.has(row.outcome) &&
      row.source === OperationSource.Mcp &&
      VERSIONED_KINDS.has(row.operationKind) &&
      row.targetArtifactId !== null &&
      row.observedTarget !== null &&
      row.invokedAt !== null
  );
  if (open.length === 0) {
    return 0;
  }
  const documentIds = [
    ...new Set(open.flatMap((row) => row.targetArtifactId ?? [])),
  ];
  const starts = open.flatMap((row) => row.invokedAt?.getTime() ?? []);
  const ends = open
    .map((row) => claimWindowEnd(row) + FINGERPRINT_WINDOW_MS)
    .filter((end) => Number.isFinite(end));
  if (starts.length === 0 || ends.length === 0) {
    return 0;
  }
  const versions = await tx.documentVersion.findMany({
    where: {
      documentId: { in: documentIds },
      createdById: owner,
      documentDetail: { artifact: { organizationId } },
      createdAt: {
        gte: new Date(Math.min(...starts)),
        lte: new Date(Math.max(...ends)),
      },
    },
    orderBy: [{ documentId: "asc" }, { version: "asc" }],
    select: { documentId: true, version: true, content: true, createdAt: true },
  });
  const previous = await previousContents(tx, organizationId, versions);
  const proven = await tx.agentSessionOperationEvidence.findMany({
    where: {
      organizationId,
      targetArtifactId: { in: documentIds },
      versionNumber: { not: null },
      OR: [
        { receiptId: { not: null } },
        { source: OperationSource.HistoricalRecord },
      ],
    },
    select: { targetArtifactId: true, versionNumber: true },
  });
  const used = new Set(
    proven.flatMap((row) =>
      row.targetArtifactId && row.versionNumber !== null
        ? [`${row.targetArtifactId}:${row.versionNumber}`]
        : []
    )
  );
  let corroborated = 0;
  for (const row of open) {
    const start = row.invokedAt?.getTime() ?? Number.NaN;
    const end = claimWindowEnd(row) + FINGERPRINT_WINDOW_MS;
    const candidates = versions.filter(
      (version) =>
        version.documentId === row.targetArtifactId &&
        !used.has(`${version.documentId}:${version.version}`) &&
        version.createdAt.getTime() >= start &&
        version.createdAt.getTime() <= end &&
        (row.operationKind === OperationKind.Create) === (version.version === 1)
    );
    const [version] = candidates;
    if (!version || candidates.length > 1) {
      continue;
    }
    const contentChanged =
      version.version === 1 ||
      previous.get(`${version.documentId}:${version.version - 1}`) !==
        version.content;
    const classification = classifyOperation({
      operationKind: storedOperationKind(row.operationKind),
      outcome: OperationEvidenceOutcome.Committed,
      targetMatched: true,
      contentChanged,
      changedFields: contentChanged ? ["content"] : [],
    });
    const corroboration = {
      source: OperationSource.HistoricalRecord,
      outcome: OperationEvidenceOutcome.Committed,
      relationshipKind: classification.kind,
      unresolvedReason: classification.unresolvedReason ?? null,
      effectiveAt: version.createdAt,
      versionNumber: version.version,
      changedFields: contentChanged ? ["content"] : [],
      policyVersion: ATTRIBUTION_POLICY_VERSION,
    };
    await tx.agentSessionOperationEvidence.update({
      where: { id: row.id, organizationId: row.organizationId },
      data: corroboration,
      select: { id: true },
    });
    Object.assign(row, corroboration);
    used.add(`${version.documentId}:${version.version}`);
    corroborated += 1;
  }
  return corroborated;
}

async function previousContents(
  tx: AgentSessionUpsertTx,
  organizationId: string,
  versions: readonly { documentId: string; version: number }[]
): Promise<Map<string, string | null>> {
  const wanted = versions.filter((version) => version.version > 1);
  if (wanted.length === 0) {
    return new Map();
  }
  const rows = await tx.documentVersion.findMany({
    where: {
      documentDetail: { artifact: { organizationId } },
      OR: wanted.map((version) => ({
        documentId: version.documentId,
        version: version.version - 1,
      })),
    },
    select: { documentId: true, version: true, content: true },
  });
  return new Map(
    rows.map((row) => [`${row.documentId}:${row.version}`, row.content])
  );
}

async function reclassifyBound(
  tx: AgentSessionUpsertTx,
  organizationId: string,
  rows: readonly EvidenceRow[]
): Promise<number> {
  const stale = rows.filter(
    (row) =>
      row.receiptId !== null && row.policyVersion < ATTRIBUTION_POLICY_VERSION
  );
  if (stale.length === 0) {
    return 0;
  }
  const receipts = await tx.artifactOperationReceipt.findMany({
    where: {
      organizationId,
      id: { in: stale.flatMap((row) => row.receiptId ?? []) },
    },
    select: RECEIPT_SELECT,
  });
  const byId = new Map(receipts.map((receipt) => [receipt.id, receipt]));
  let reclassified = 0;
  for (const row of stale) {
    const receipt = row.receiptId ? byId.get(row.receiptId) : undefined;
    if (!receipt) {
      continue;
    }
    await tx.agentSessionOperationEvidence.update({
      where: { id: row.id, organizationId: row.organizationId },
      data: receiptBindingUpdate(receipt),
      select: { id: true },
    });
    reclassified += 1;
  }
  return reclassified;
}

function changedAnyEvidence(result: SessionBackfillResult): boolean {
  return (
    result.bound +
      result.corroborated +
      result.reclassified +
      result.finalized >
    0
  );
}
