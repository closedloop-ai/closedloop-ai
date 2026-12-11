import { createHash } from "node:crypto";
import { stableStringify } from "@closedloop-ai/loops-api/stable-stringify";
import { AGENT_COMPONENT_INVOCATION_SYNC_MAX_PART_ITEMS } from "@repo/api/src/types/agent-component-invocation";
import { Prisma, type TransactionClient } from "@repo/database";
import { log } from "@repo/observability/log";
import {
  deleteCompletedInactiveGenerations,
  type GenerationRecord,
  INVOCATION_HASH_SELECT,
  type ResolutionUpdate,
  type StagedInvocationRow,
} from "./component-invocation-helpers";
import type { StagedPartRecord } from "./component-invocation-staging";
import { SessionSyncMetric } from "./session-sync-metrics";

export type PersistedInvocation = Omit<StagedInvocationRow, "id"> & {
  agentComponentId: string | null;
  definitionVersionId: string | null;
  sourceOccurrenceId: string | null;
};

export type ActivationRow = {
  partIndex: number;
  columns: PersistedInvocation;
};

export type ActiveInvocationRow = Omit<
  PersistedInvocation,
  "definitionContent"
> & {
  id: string;
  partId: string;
  definitionContentDigest: Uint8Array;
};

export type ActivationDelta = {
  activeRows: number;
  unchanged: number;
  resequenced: number;
  rewritten: number;
  inserted: number;
  deleted: number;
};

export type ResequencedRow = { id: string; sequence: number };

const { definitionContent: _definitionContent, ...HASH_COLUMNS_BUT_CONTENT } =
  INVOCATION_HASH_SELECT;

export const ACTIVE_INVOCATION_SELECT = {
  ...HASH_COLUMNS_BUT_CONTENT,
  definitionContentDigest: true,
  agentComponentId: true,
  definitionVersionId: true,
  sourceOccurrenceId: true,
  partId: true,
} as const satisfies Record<keyof ActiveInvocationRow, true>;

const INVOCATION_WRITE_BATCH_ROWS =
  AGENT_COMPONENT_INVOCATION_SYNC_MAX_PART_ITEMS;

export function persistedInvocation(
  row: StagedInvocationRow,
  update: ResolutionUpdate
): PersistedInvocation {
  const { id: _id, ...columns } = row;
  return {
    ...columns,

    componentKind: update.componentKind ?? row.componentKind,
    componentKey: update.componentKey ?? row.componentKey,
    normalizedName: update.normalizedName ?? row.normalizedName,
    agentComponentId: update.agentComponentId,
    attributionStatus: update.attributionStatus,
    definitionHash: update.definitionHash,
    normalizerContractVersion: update.normalizerContractVersion,
    definitionVersionId: update.definitionVersionId,
    sourceOccurrenceId: update.sourceOccurrenceId,
  };
}

export function planActiveRowDelta(
  active: readonly ActiveInvocationRow[],
  incoming: readonly ActivationRow[]
): {
  deleteIds: string[];
  resequence: ResequencedRow[];
  inserts: ActivationRow[];
  delta: ActivationDelta;
} {
  const activeById = new Map(
    active.map((row) => [row.externalInvocationId, row])
  );
  const seen = new Set<string>();
  const deleteIds: string[] = [];
  const resequence: ResequencedRow[] = [];
  const inserts: ActivationRow[] = [];
  let rewritten = 0;
  for (const next of incoming) {
    const key = next.columns.externalInvocationId;
    if (seen.has(key)) {
      throw new Error("Duplicate invocation id in a complete generation");
    }
    seen.add(key);
    const current = activeById.get(key);
    if (current) {
      const change = rowChange(current, next.columns);
      if (change === RowChange.None) {
        continue;
      }
      if (change === RowChange.SequenceOnly) {
        resequence.push({ id: current.id, sequence: next.columns.sequence });
        continue;
      }
      deleteIds.push(current.id);
      rewritten += 1;
    }
    inserts.push(next);
  }
  for (const row of active) {
    if (!seen.has(row.externalInvocationId)) {
      deleteIds.push(row.id);
    }
  }
  return {
    deleteIds,
    resequence,
    inserts,
    delta: {
      activeRows: active.length,
      unchanged: incoming.length - inserts.length - resequence.length,
      resequenced: resequence.length,
      rewritten,
      inserted: inserts.length - rewritten,
      deleted: deleteIds.length - rewritten,
    },
  };
}

export function reportGenerationActivation(
  context: {
    organizationId: string;
    computeTargetId: string;
    externalSessionId: string;
    externalGenerationId: string;
  },
  delta: ActivationDelta
): void {
  try {
    log.info("Activated agent component invocation generation", {
      metric: SessionSyncMetric.InvocationGenerationActivated,
      ...context,
      ...delta,
    });
  } catch {}
}

export async function activateGeneration(
  tx: TransactionClient,
  input: {
    generation: GenerationRecord;
    activeGeneration: GenerationRecord | null;
    parts: readonly StagedPartRecord[];
    rows: readonly ActivationRow[];
    hasLegacyRows: boolean;
    now: Date;
  }
): Promise<ActivationDelta> {
  const target = input.activeGeneration ?? input.generation;
  let delta: ActivationDelta;
  if (input.activeGeneration) {
    delta = await absorbIntoActiveGeneration(tx, input.activeGeneration, input);
  } else {
    await activateStagingGeneration(tx, input);
    delta = {
      activeRows: 0,
      unchanged: 0,
      resequenced: 0,
      rewritten: 0,
      inserted: input.rows.length,
      deleted: 0,
    };
  }
  await deleteCompletedInactiveGenerations(
    tx,
    target.agentSessionId,
    target.id
  );

  // invocation-only sessions without a join. Last, because the session slice
  // waits on this row from this update to commit.
  await tx.sessionDetail.update({
    where: { artifactId: target.agentSessionId },
    data: { componentInvocationCount: input.rows.length },
    select: { artifactId: true },
  });
  return delta;
}

async function activateStagingGeneration(
  tx: TransactionClient,
  input: {
    generation: GenerationRecord;
    parts: readonly StagedPartRecord[];
    rows: readonly ActivationRow[];
    hasLegacyRows: boolean;
    now: Date;
  }
): Promise<void> {
  const { generation } = input;
  if (input.hasLegacyRows) {
    await tx.agentComponentInvocation.deleteMany({
      where: { generationId: generation.id },
    });
  }
  const partIdByIndex = new Map(
    input.parts.map((part) => [part.partIndex, part.id])
  );
  await insertRows(tx, generation.id, partIdByIndex, input.rows);
  await tx.$executeRaw(Prisma.sql`
    UPDATE agent_component_invocation_parts
    SET staged_items = NULL, staged_invocation_ids = NULL
    WHERE generation_id = ${generation.id}::uuid
  `);
  await tx.agentComponentInvocationGeneration.updateMany({
    where: {
      agentSessionId: generation.agentSessionId,
      activeAt: { not: null },
    },
    data: { activeAt: null },
  });
  await tx.agentComponentInvocationGeneration.update({
    where: { id: generation.id },
    data: { activeAt: input.now, completedAt: input.now },
    select: { id: true },
  });
}

async function absorbIntoActiveGeneration(
  tx: TransactionClient,
  active: GenerationRecord,
  input: {
    generation: GenerationRecord;
    parts: readonly StagedPartRecord[];
    rows: readonly ActivationRow[];
    now: Date;
  }
): Promise<ActivationDelta> {
  await tx.agentComponentInvocationGeneration.deleteMany({
    where: { id: input.generation.id },
  });
  const activeRows = await readActiveRows(tx, active.id);
  const plan = planActiveRowDelta(activeRows, input.rows);
  for (const ids of chunk(plan.deleteIds)) {
    await tx.agentComponentInvocation.deleteMany({
      where: { id: { in: ids } },
    });
  }
  for (const batch of chunk(plan.resequence)) {
    await resequenceRows(tx, batch, input.now);
  }
  const partIdByIndex = await adoptPartLedger(tx, active.id, input.parts);
  await insertRows(tx, active.id, partIdByIndex, plan.inserts);
  await tx.agentComponentInvocationGeneration.update({
    where: { id: active.id },
    data: {
      externalGenerationId: input.generation.externalGenerationId,
      sourceUpdatedAt: input.generation.sourceUpdatedAt,
      dataRevision: input.generation.dataRevision,
      sourceSequence: input.generation.sourceSequence,
      expectedPartCount: input.generation.expectedPartCount,
      activeAt: input.now,
      completedAt: input.now,
    },
    select: { id: true },
  });
  return plan.delta;
}

async function adoptPartLedger(
  tx: TransactionClient,
  generationId: string,
  ledger: readonly StagedPartRecord[]
): Promise<Map<number, string>> {
  const current = await tx.agentComponentInvocationPart.findMany({
    where: { generationId },
    select: {
      id: true,
      partIndex: true,
      partHash: true,
      itemCount: true,
      payloadBytes: true,
    },
  });
  const currentByIndex = new Map(current.map((part) => [part.partIndex, part]));
  const partIdByIndex = new Map<number, string>();
  for (const part of ledger) {
    const existing = currentByIndex.get(part.partIndex);
    const values = {
      partHash: part.partHash,
      itemCount: part.itemCount,
      payloadBytes: part.payloadBytes,
    };
    if (!existing) {
      const created = await tx.agentComponentInvocationPart.create({
        data: { generationId, partIndex: part.partIndex, ...values },
        select: { id: true },
      });
      partIdByIndex.set(part.partIndex, created.id);
      continue;
    }
    partIdByIndex.set(part.partIndex, existing.id);
    if (
      existing.partHash !== values.partHash ||
      existing.itemCount !== values.itemCount ||
      existing.payloadBytes !== values.payloadBytes
    ) {
      await tx.agentComponentInvocationPart.update({
        where: { id: existing.id },
        data: values,
        select: { id: true },
      });
    }
  }
  const droppedIds = current
    .filter((part) => !partIdByIndex.has(part.partIndex))
    .map((part) => part.id);
  if (droppedIds.length > 0) {
    await tx.agentComponentInvocation.updateMany({
      where: { partId: { in: droppedIds } },
      data: { partId: firstPartId(partIdByIndex) },
    });
    await tx.agentComponentInvocationPart.deleteMany({
      where: { id: { in: droppedIds } },
    });
  }
  return partIdByIndex;
}

async function insertRows(
  tx: TransactionClient,
  generationId: string,
  partIdByIndex: ReadonlyMap<number, string>,
  rows: readonly ActivationRow[]
): Promise<void> {
  for (const batch of chunk(rows)) {
    await tx.agentComponentInvocation.createMany({
      data: batch.map(({ partIndex, columns }) => ({
        ...columns,
        anchor: JSON.parse(JSON.stringify(columns.anchor)),
        generationId,
        partId: partIdForIndex(partIdByIndex, partIndex),
      })),
    });
  }
}

function partIdForIndex(
  partIdByIndex: ReadonlyMap<number, string>,
  partIndex: number
): string {
  const partId = partIdByIndex.get(partIndex);
  if (partId === undefined) {
    throw new Error("Invocation row names a part its generation lacks");
  }
  return partId;
}

function firstPartId(partIdByIndex: ReadonlyMap<number, string>): string {
  return partIdForIndex(partIdByIndex, 0);
}

function storedRowKey(row: ComparedInvocation): string {
  const normalized: Record<string, unknown> = {};
  for (const [column, value] of Object.entries(row)) {
    if (column === "id" || column === "partId") {
      continue;
    }
    normalized[column] = storedValue(column, value);
  }
  return stableStringify(normalized);
}

function storedValue(column: string, value: unknown): unknown {
  if (value === null || value === undefined) {
    return null;
  }
  if (column === "estimatedCost") {
    return Number(value).toFixed(6);
  }
  if (value instanceof Date) {
    return value.getTime();
  }
  if (typeof value === "bigint") {
    return value.toString();
  }
  if (value instanceof Uint8Array) {
    return Buffer.from(value).toString("hex");
  }
  return value;
}

function chunk<T>(values: readonly T[]): T[][] {
  const batches: T[][] = [];
  for (
    let start = 0;
    start < values.length;
    start += INVOCATION_WRITE_BATCH_ROWS
  ) {
    batches.push(values.slice(start, start + INVOCATION_WRITE_BATCH_ROWS));
  }
  return batches;
}

type ComparedInvocation = Omit<ActiveInvocationRow, "id" | "partId">;

export function definitionContentDigest(content: string | null): Uint8Array {
  return content === null
    ? new Uint8Array()
    : createHash("sha256").update(content, "utf8").digest();
}

function incomingRowKey({
  definitionContent,
  ...columns
}: PersistedInvocation): string {
  return storedRowKey({
    ...columns,
    definitionContentDigest: definitionContentDigest(definitionContent),
  });
}

async function readActiveRows(
  tx: TransactionClient,
  generationId: string
): Promise<ActiveInvocationRow[]> {
  const rows = await tx.agentComponentInvocation.findMany({
    where: { generationId },
    select: ACTIVE_INVOCATION_SELECT,
  });
  const legacyContent = rows.some((row) => row.definitionContentDigest === null)
    ? await readLegacyDefinitionContent(tx, generationId)
    : new Map<string, string | null>();
  return rows.map(({ definitionContentDigest: digest, ...row }) => ({
    ...row,
    definitionContentDigest: digest ?? legacyDigest(legacyContent, row.id),
  }));
}

async function readLegacyDefinitionContent(
  tx: TransactionClient,
  generationId: string
): Promise<Map<string, string | null>> {
  const rows = await tx.agentComponentInvocation.findMany({
    where: { generationId, definitionContentDigest: null },
    select: { id: true, definitionContent: true },
  });
  return new Map(rows.map((row) => [row.id, row.definitionContent]));
}

function legacyDigest(
  contentById: ReadonlyMap<string, string | null>,
  id: string
): Uint8Array {
  const content = contentById.get(id);
  if (content === undefined) {
    throw new Error("Active invocation row changed between its two reads");
  }
  return definitionContentDigest(content);
}

const RowChange = {
  None: "none",
  SequenceOnly: "sequence_only",
  Other: "other",
} as const;
type RowChange = (typeof RowChange)[keyof typeof RowChange];

function rowChange(
  current: ActiveInvocationRow,
  next: PersistedInvocation
): RowChange {
  const nextKey = incomingRowKey(next);
  if (storedRowKey(current) === nextKey) {
    return RowChange.None;
  }
  if (
    current.sequence !== next.sequence &&
    storedRowKey({ ...current, sequence: next.sequence }) === nextKey
  ) {
    return RowChange.SequenceOnly;
  }
  return RowChange.Other;
}

async function resequenceRows(
  tx: TransactionClient,
  rows: readonly ResequencedRow[],
  now: Date
): Promise<void> {
  await tx.$executeRaw(Prisma.sql`
    UPDATE agent_component_invocations AS invocation
    SET sequence = moved.sequence, updated_at = ${now}
    FROM unnest(
      ${rows.map((row) => row.id)}::uuid[],
      ${rows.map((row) => row.sequence)}::int[]
    ) AS moved(id, sequence)
    WHERE invocation.id = moved.id
  `);
}
