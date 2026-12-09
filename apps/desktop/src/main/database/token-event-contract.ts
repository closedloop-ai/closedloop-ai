import { createHash } from "node:crypto";
import { stableStringify } from "@closedloop-ai/loops-api/stable-stringify";
import {
  TokenCostBasis,
  TokenCostCompleteness,
  TokenCostCompletenessReason,
  type TokenCostSummary,
  type TokenSourceIdentity,
  TokenSourceIdentityAvailability,
  TokenSourceIdentityUnavailableReason,
  tokenCostSummarySchema,
  tokenEventTransportIdSchema,
  tokenSourceIdentitySchema,
} from "@repo/api/src/types/token-cost-provenance";
import { z } from "zod";
import type { NormalizedTokenRecord } from "../collectors/types.js";
import { effectiveParsePolicy } from "../parse-policy/effective-parse-policy.js";
import { EVENT_INSERT_PARAM_CAP } from "./db-constants.js";
import { tokenCountValue } from "./db-helpers.js";
import type { Prisma } from "./generated/client.js";
import {
  CANONICAL_UTC_TIMESTAMP_GLOB_SQL,
  canonicalizeHealableTimestampSql,
  isCanonicalUtcTimestamp,
} from "./session-timestamp-form.js";
import { buildValuesTuples, chunkRowsByParamCap } from "./sql-values-tuples.js";
import {
  buildLegacyTokenEventIdentityCounts,
  buildReusableTokenEventTransportIds,
  consumeLegacyTokenEventIdentity,
  consumeReusableTokenEventTransportId,
  generatedTransportId,
  normalizeTokenEventRecord,
  nullableTokenCount,
  type ReusableTokenEventTransportIds,
  type StoredTokenEventIdentityRow,
  transportIdBasis,
} from "./token-event-identity.js";

export type TokenEventRecord = NormalizedTokenRecord;

export type PersistedTokenEventRecord = Omit<
  TokenEventRecord,
  "transportId" | "sourceIdentity"
> & {
  transportId: string;
  sourceIdentity: TokenSourceIdentity;
};

type PersistedReplayRow = {
  model: string;
  created_at: string;
  input_tokens: unknown;
  output_tokens: unknown;
  cache_read_tokens: unknown;
  cache_write_tokens: unknown;
  cache_write_5m_tokens: unknown;
  cache_write_1h_tokens: unknown;
  source_identity: unknown;
  cost_summary: unknown;
};

type PersistedReplayRowWithTransportId = PersistedReplayRow & {
  transport_id: string;
};

const TokenEventTimestampForm = {
  Canonical: "canonical",
  Stored: "stored",
} as const;

type TokenEventTimestampForm =
  (typeof TokenEventTimestampForm)[keyof typeof TokenEventTimestampForm];

type TokenEventHighWaterMark = {
  form: TokenEventTimestampForm;
  value: string | null;
};

type TokenEventHighWaterMarkRow = {
  stored_hwm: string | null;
  canonical_hwm: string | null;
  stored_form: string;
};

export async function replaceTokenEvents(
  tx: Prisma.TransactionClient,
  sessionId: string,
  records: readonly TokenEventRecord[],
  ownerAttribution: boolean = effectiveParsePolicy().attributionEvidence
): Promise<PersistedTokenEventRecord[]> {
  const reusableTransportIds = await loadReusableTokenEventTransportIds(
    tx,
    sessionId
  );
  const persistedRecords = materializeTokenEventRecords(
    sessionId,
    records,
    reusableTransportIds
  );
  await tx.$executeRawUnsafe(
    "DELETE FROM token_events WHERE session_id = $1",
    sessionId
  );
  await insertTokenEventsBatched(
    tx,
    sessionId,
    persistedRecords,
    ownerAttribution
  );
  return persistedRecords;
}

export async function appendTokenEvents(
  tx: Prisma.TransactionClient,
  sessionId: string,
  records: readonly TokenEventRecord[],
  ownerAttribution: boolean = effectiveParsePolicy().attributionEvidence
): Promise<PersistedTokenEventRecord[]> {
  const hwm = await loadTokenEventHighWaterMark(tx, sessionId, records);
  const persistedRecords = materializeTokenEventRecords(
    sessionId,
    records,
    await loadReusableTokenEventTransportIdsAtMark(tx, sessionId, hwm.value)
  );
  const replayRowsByTransportId = await loadOlderExplicitReplayRows(
    tx,
    sessionId,
    records,
    persistedRecords,
    hwm.value
  );
  const legacyIdentityCounts =
    hwm.value !== null &&
    persistedRecords.some((record) => record.timestamp === hwm.value)
      ? await loadLegacyTokenEventIdentityCounts(tx, sessionId, hwm.form)
      : new Map<string, number>();
  const insertedRecords: PersistedTokenEventRecord[] = [];
  for (const [index, record] of persistedRecords.entries()) {
    if (
      !record.timestamp ||
      (hwm.value !== null && record.timestamp < hwm.value)
    ) {
      if (
        record.timestamp &&
        records[index]?.transportId !== undefined &&
        !(await reconcileTokenEventReplayOptional(
          tx,
          sessionId,
          replayRowsByTransportId.get(record.transportId),
          record
        ))
      ) {
        throw transportIdentityCollisionError(sessionId, record.transportId);
      }
      continue;
    }
    if (
      record.timestamp === hwm.value &&
      consumeLegacyTokenEventIdentity(legacyIdentityCounts, sessionId, record)
    ) {
      continue;
    }
    const inserted = await insertTokenEvent(
      tx,
      sessionId,
      record,
      ownerAttribution
    );
    if (inserted > 0) {
      insertedRecords.push(record);
      continue;
    }
    await assertReplayMatches(tx, sessionId, record);
  }
  return insertedRecords;
}

export function resolveTokenEventCostSummary(
  record: TokenEventRecord,
  estimatedCostUsd: number | undefined
): TokenCostSummary {
  if (record.costSummary !== undefined) {
    return tokenCostSummarySchema.parse(record.costSummary);
  }
  const reason =
    record.sourceIdentity?.availability ===
      TokenSourceIdentityAvailability.Unavailable &&
    record.sourceIdentity.reason !==
      TokenSourceIdentityUnavailableReason.LegacyRecord
      ? TokenCostCompletenessReason.SourceIdentityUnavailable
      : TokenCostCompletenessReason.LegacyRecord;
  if (estimatedCostUsd !== undefined) {
    return tokenCostSummarySchema.parse({
      completeness: TokenCostCompleteness.Partial,
      reason,
      subtotalUsd: estimatedCostUsd,
      lanes: [
        {
          basis: TokenCostBasis.ApiEstimated,
          subtotalUsd: estimatedCostUsd,
        },
      ],
    });
  }
  return unavailableCostSummary(reason);
}

export function parseStoredTokenSourceIdentity(
  value: unknown
): TokenSourceIdentity | undefined {
  if (value === null || value === undefined) {
    return undefined;
  }
  const parsed = parseStoredJson(value);
  if (parsed.kind === "malformed") {
    return unavailableSourceIdentity(
      TokenSourceIdentityUnavailableReason.Malformed
    );
  }
  const identity = tokenSourceIdentitySchema.safeParse(parsed.value);
  return identity.success
    ? identity.data
    : unavailableSourceIdentity(
        knownSourceIdentityDiscriminantSchema.safeParse(parsed.value).success
          ? TokenSourceIdentityUnavailableReason.Malformed
          : TokenSourceIdentityUnavailableReason.Unknown
      );
}

export function parseStoredTokenCostSummary(
  value: unknown
): TokenCostSummary | undefined {
  if (value === null || value === undefined) {
    return undefined;
  }
  const parsed = parseStoredJson(value);
  if (parsed.kind === "malformed") {
    return unavailableCostSummary(TokenCostCompletenessReason.Malformed);
  }
  const locallyDerived = storedLocalTokenCostSummarySchema.safeParse(
    parsed.value
  );
  if (locallyDerived.success) {
    return locallyDerived.data.summary;
  }
  const summary = tokenCostSummarySchema.safeParse(parsed.value);
  return summary.success
    ? summary.data
    : unavailableCostSummary(
        knownCostCompletenessDiscriminantSchema.safeParse(parsed.value).success
          ? TokenCostCompletenessReason.Malformed
          : TokenCostCompletenessReason.Unknown
      );
}

export function isLocallyDerivedStoredTokenCostSummary(
  value: unknown
): boolean {
  if (value === null || value === undefined) {
    return false;
  }
  const parsed = parseStoredJson(value);
  return (
    parsed.kind === "parsed" &&
    storedLocalTokenCostSummarySchema.safeParse(parsed.value).success
  );
}

export function serializeTokenEventCostSummary(
  record: TokenEventRecord,
  estimatedCostUsd: number | undefined
): string {
  const summary = resolveTokenEventCostSummary(record, estimatedCostUsd);
  return JSON.stringify(
    record.costSummary === undefined && estimatedCostUsd === undefined
      ? storedLocalTokenCostSummarySchema.parse({
          origin: StoredTokenCostSummaryOrigin.Local,
          summary,
        })
      : summary
  );
}

function materializeTokenEventRecords(
  sessionId: string,
  records: readonly TokenEventRecord[],
  reusableTransportIds: ReusableTokenEventTransportIds = {
    idsByIdentity: new Map(),
    identityByTransportId: new Map(),
  }
): PersistedTokenEventRecord[] {
  const seenTransportIds = new Set<string>();
  const sourceOccurrences = new Map<string, number>();
  return records.map((record, occurrence) => {
    const sourceIdentity = tokenSourceIdentitySchema.parse(
      record.sourceIdentity ?? legacyUnavailableSourceIdentity()
    );
    const basis = transportIdBasis(
      record,
      sourceIdentity,
      occurrence,
      sourceOccurrences
    );
    const reusableTransportId = consumeReusableTokenEventTransportId(
      reusableTransportIds,
      record,
      record.transportId
    );
    const transportId = tokenEventTransportIdSchema.parse(
      reusableTransportId ??
        record.transportId ??
        generatedTransportId(sessionId, record, basis)
    );
    if (seenTransportIds.has(transportId)) {
      throw new Error(
        `duplicate token event transportId in session ${sessionId}: digest=${transportIdDiagnostic(transportId)}`
      );
    }
    seenTransportIds.add(transportId);
    return {
      ...record,
      transportId,
      sourceIdentity,
      ...(record.costSummary === undefined
        ? {}
        : { costSummary: tokenCostSummarySchema.parse(record.costSummary) }),
    };
  });
}

async function loadReusableTokenEventTransportIds(
  tx: Prisma.TransactionClient,
  sessionId: string
): Promise<ReusableTokenEventTransportIds> {
  const rows = await tx.$queryRawUnsafe<StoredTokenEventIdentityRow[]>(
    `SELECT transport_id, model, created_at, input_tokens, output_tokens,
            cache_read_tokens, cache_write_tokens, cache_write_5m_tokens,
            cache_write_1h_tokens
       FROM token_events
      WHERE session_id = $1`,
    sessionId
  );
  return buildReusableTokenEventTransportIds(sessionId, rows);
}

async function loadLegacyTokenEventIdentityCounts(
  tx: Prisma.TransactionClient,
  sessionId: string,
  form: TokenEventTimestampForm
): Promise<Map<string, number>> {
  const createdAtExpr =
    form === TokenEventTimestampForm.Canonical
      ? canonicalizeHealableTimestampSql("created_at")
      : "created_at";
  const rows = await tx.$queryRawUnsafe<StoredTokenEventIdentityRow[]>(
    `SELECT transport_id, model, ${createdAtExpr} AS created_at, input_tokens,
            output_tokens, cache_read_tokens, cache_write_tokens,
            cache_write_5m_tokens, cache_write_1h_tokens
       FROM token_events
      WHERE session_id = $1 AND transport_id IS NULL`,
    sessionId
  );
  return buildLegacyTokenEventIdentityCounts(sessionId, rows);
}

async function loadTokenEventHighWaterMark(
  tx: Prisma.TransactionClient,
  sessionId: string,
  records: readonly TokenEventRecord[]
): Promise<TokenEventHighWaterMark> {
  const rows = await tx.$queryRawUnsafe<TokenEventHighWaterMarkRow[]>(
    `SELECT MAX(created_at) AS stored_hwm,
            MAX(canonical) AS canonical_hwm,
            CASE WHEN COUNT(canonical) = COUNT(created_at)
                      AND COUNT(unhealable_identity) = 0
                 THEN '${TokenEventTimestampForm.Canonical}'
                 ELSE '${TokenEventTimestampForm.Stored}' END AS stored_form
       FROM (
         SELECT created_at,
                ${canonicalizeHealableTimestampSql("created_at")} AS canonical,
                CASE WHEN transport_id IS NOT NULL
                          AND created_at NOT GLOB ${CANONICAL_UTC_TIMESTAMP_GLOB_SQL}
                     THEN 1 END AS unhealable_identity
           FROM token_events
          WHERE session_id = $1
       )`,
    sessionId
  );
  const row = rows[0];
  const canonical =
    row?.stored_form === TokenEventTimestampForm.Canonical &&
    records.every(
      (record) => !record.timestamp || isCanonicalUtcTimestamp(record.timestamp)
    );
  if (canonical) {
    return {
      form: TokenEventTimestampForm.Canonical,
      value: row?.canonical_hwm ?? null,
    };
  }
  return {
    form: TokenEventTimestampForm.Stored,
    value: row?.stored_hwm ?? null,
  };
}

async function insertTokenEventsBatched(
  tx: Prisma.TransactionClient,
  sessionId: string,
  records: readonly PersistedTokenEventRecord[],
  ownerAttribution: boolean
): Promise<void> {
  const rows = records.flatMap((record) => {
    if (!record.timestamp) {
      return [];
    }
    return [tokenEventInsertRow(sessionId, record, ownerAttribution)];
  });
  for (const chunk of chunkRowsByParamCap(
    rows,
    TOKEN_EVENT_INSERT_COLUMN_COUNT
  )) {
    const { tuples, params } = buildValuesTuples(chunk);
    await tx.$executeRawUnsafe(
      `INSERT INTO token_events (${TOKEN_EVENT_INSERT_COLUMNS})
       VALUES ${tuples.join(", ")}`,
      ...params
    );
  }
}

function insertTokenEvent(
  tx: Prisma.TransactionClient,
  sessionId: string,
  record: PersistedTokenEventRecord,
  ownerAttribution: boolean
): Promise<number> {
  const row = tokenEventInsertRow(sessionId, record, ownerAttribution);
  const placeholders = row.map((_, index) => `$${index + 1}`).join(", ");
  return tx.$executeRawUnsafe(
    `INSERT INTO token_events (${TOKEN_EVENT_INSERT_COLUMNS})
     VALUES (${placeholders})
     ON CONFLICT(session_id, transport_id) WHERE transport_id IS NOT NULL
     DO NOTHING`,
    ...row
  );
}

function tokenEventInsertRow(
  sessionId: string,
  record: PersistedTokenEventRecord,
  ownerAttribution: boolean
): unknown[] {
  const storageCounts = normalizeTokenEventRecord(record, "token_events");
  return [
    sessionId,
    record.transportId,
    record.model,
    record.timestamp,
    storageCounts.input,
    storageCounts.output,
    storageCounts.cacheRead,
    storageCounts.cacheWrite,
    storageCounts.cacheWriteTtl ? storageCounts.cacheWriteTtl.fiveM : null,
    storageCounts.cacheWriteTtl ? storageCounts.cacheWriteTtl.oneH : null,
    JSON.stringify(tokenSourceIdentitySchema.parse(record.sourceIdentity)),
    JSON.stringify(
      tokenCostSummarySchema.parse(
        record.costSummary ?? legacyUnavailableCostSummary()
      )
    ),
    ownerAttribution ? (record.subagentId ?? null) : null,
  ];
}

async function assertReplayMatches(
  tx: Prisma.TransactionClient,
  sessionId: string,
  record: PersistedTokenEventRecord
): Promise<void> {
  const rows = await tx.$queryRawUnsafe<PersistedReplayRow[]>(
    `SELECT model, created_at, input_tokens, output_tokens, cache_read_tokens,
            cache_write_tokens, cache_write_5m_tokens, cache_write_1h_tokens,
            source_identity, cost_summary
       FROM token_events
      WHERE session_id = $1 AND transport_id = $2`,
    sessionId,
    record.transportId
  );
  const existing = rows[0];
  if (
    existing === undefined ||
    !(await reconcileTokenEventReplay(tx, sessionId, existing, record))
  ) {
    throw transportIdentityCollisionError(sessionId, record.transportId);
  }
}

async function loadOlderExplicitReplayRows(
  tx: Prisma.TransactionClient,
  sessionId: string,
  sourceRecords: readonly TokenEventRecord[],
  persistedRecords: readonly PersistedTokenEventRecord[],
  hwm: string | null
): Promise<Map<string, PersistedReplayRow>> {
  if (hwm === null) {
    return new Map();
  }
  const transportIds = Array.from(
    new Set(
      persistedRecords.flatMap((record, index) =>
        record.timestamp &&
        record.timestamp < hwm &&
        sourceRecords[index]?.transportId !== undefined
          ? [record.transportId]
          : []
      )
    )
  );
  const rowsByTransportId = new Map<string, PersistedReplayRow>();
  const idsPerQuery = EVENT_INSERT_PARAM_CAP - 1;
  for (let offset = 0; offset < transportIds.length; offset += idsPerQuery) {
    const ids = transportIds.slice(offset, offset + idsPerQuery);
    const placeholders = ids.map((_, index) => `$${index + 2}`).join(", ");
    const rows = await tx.$queryRawUnsafe<PersistedReplayRowWithTransportId[]>(
      `SELECT transport_id, model, created_at, input_tokens, output_tokens,
              cache_read_tokens, cache_write_tokens, cache_write_5m_tokens,
              cache_write_1h_tokens, source_identity, cost_summary
         FROM token_events
        WHERE session_id = $1 AND transport_id IN (${placeholders})`,
      sessionId,
      ...ids
    );
    for (const row of rows) {
      rowsByTransportId.set(row.transport_id, row);
    }
  }
  return rowsByTransportId;
}

async function reconcileTokenEventReplayOptional(
  tx: Prisma.TransactionClient,
  sessionId: string,
  existing: PersistedReplayRow | undefined,
  record: PersistedTokenEventRecord
): Promise<boolean> {
  return (
    existing === undefined ||
    (await reconcileTokenEventReplay(tx, sessionId, existing, record))
  );
}

async function reconcileTokenEventReplay(
  tx: Prisma.TransactionClient,
  sessionId: string,
  existing: PersistedReplayRow,
  record: PersistedTokenEventRecord
): Promise<boolean> {
  if (!immutableReplayFieldsMatch(existing, record)) {
    return false;
  }
  const storedSourceIdentity = parseStoredTokenSourceIdentity(
    existing.source_identity
  );
  if (
    sourceIdentityMatchesReplay(storedSourceIdentity, record.sourceIdentity)
  ) {
    return true;
  }
  if (
    !isOrderedSourceIdentityExtension(
      storedSourceIdentity,
      record.sourceIdentity
    )
  ) {
    return false;
  }
  const updated = await tx.$executeRawUnsafe(
    `UPDATE token_events
        SET source_identity = $1
      WHERE session_id = $2 AND transport_id = $3`,
    JSON.stringify(tokenSourceIdentitySchema.parse(record.sourceIdentity)),
    sessionId,
    record.transportId
  );
  return updated === 1;
}

function immutableReplayFieldsMatch(
  existing: PersistedReplayRow,
  record: PersistedTokenEventRecord
): boolean {
  const counts = normalizeTokenEventRecord(record, "token_events.replay");
  const costSummary = parseStoredTokenCostSummary(existing.cost_summary);
  return (
    existing.model === record.model &&
    existing.created_at === record.timestamp &&
    tokenCountValue(existing.input_tokens, "token_events.replay.input") ===
      counts.input &&
    tokenCountValue(existing.output_tokens, "token_events.replay.output") ===
      counts.output &&
    tokenCountValue(
      existing.cache_read_tokens,
      "token_events.replay.cache_read"
    ) === counts.cacheRead &&
    tokenCountValue(
      existing.cache_write_tokens,
      "token_events.replay.cache_write"
    ) === counts.cacheWrite &&
    nullableTokenCount(existing.cache_write_5m_tokens) ===
      (counts.cacheWriteTtl?.fiveM ?? null) &&
    nullableTokenCount(existing.cache_write_1h_tokens) ===
      (counts.cacheWriteTtl?.oneH ?? null) &&
    (record.costSummary === undefined ||
      (costSummary !== undefined &&
        stableStringify(costSummary) === stableStringify(record.costSummary)))
  );
}

function isOrderedSourceIdentityExtension(
  stored: TokenSourceIdentity | undefined,
  incoming: TokenSourceIdentity
): boolean {
  if (
    stored?.availability !== TokenSourceIdentityAvailability.Available ||
    incoming.availability !== TokenSourceIdentityAvailability.Available ||
    stored.scheme !== incoming.scheme ||
    stored.sourceRecordIds.length >= incoming.sourceRecordIds.length
  ) {
    return false;
  }
  return stored.sourceRecordIds.every(
    (sourceRecordId, index) =>
      incoming.sourceRecordIds[index] === sourceRecordId
  );
}

function sourceIdentityMatchesReplay(
  stored: TokenSourceIdentity | undefined,
  incoming: TokenSourceIdentity
): boolean {
  if (
    stored?.availability === TokenSourceIdentityAvailability.Unavailable &&
    stored.reason === TokenSourceIdentityUnavailableReason.LegacyRecord
  ) {
    return true;
  }
  return (
    stored !== undefined &&
    stableStringify(stored) === stableStringify(incoming)
  );
}

function parseStoredJson(
  value: unknown
): { kind: "parsed"; value: unknown } | { kind: "malformed" } {
  if (typeof value !== "string") {
    return { kind: "malformed" };
  }
  try {
    return { kind: "parsed", value: JSON.parse(value) };
  } catch {
    return { kind: "malformed" };
  }
}

function legacyUnavailableSourceIdentity(): TokenSourceIdentity {
  return unavailableSourceIdentity(
    TokenSourceIdentityUnavailableReason.LegacyRecord
  );
}

function unavailableSourceIdentity(
  reason: TokenSourceIdentityUnavailableReason
): TokenSourceIdentity {
  return {
    availability: TokenSourceIdentityAvailability.Unavailable,
    reason,
  };
}

function legacyUnavailableCostSummary(): TokenCostSummary {
  return unavailableCostSummary(TokenCostCompletenessReason.LegacyRecord);
}

function unavailableCostSummary(
  reason: TokenCostCompletenessReason
): TokenCostSummary {
  return {
    completeness: TokenCostCompleteness.Unavailable,
    reason,
  };
}

export const StoredTokenCostSummaryOrigin = {
  Local: "local",
} as const;

const storedLocalTokenCostSummarySchema = z
  .object({
    origin: z.literal(StoredTokenCostSummaryOrigin.Local),
    summary: tokenCostSummarySchema,
  })
  .passthrough();

const knownSourceIdentityDiscriminantSchema = z
  .object({ availability: z.enum(TokenSourceIdentityAvailability) })
  .passthrough();

const knownCostCompletenessDiscriminantSchema = z
  .object({ completeness: z.enum(TokenCostCompleteness) })
  .passthrough();

function transportIdentityCollisionError(
  sessionId: string,
  transportId: string
): Error {
  return new Error(
    `token event transport identity collision for session ${sessionId}: digest=${transportIdDiagnostic(transportId)}`
  );
}

function transportIdDiagnostic(transportId: string): string {
  return createHash("sha256").update(transportId).digest("hex").slice(0, 16);
}

const TOKEN_EVENT_INSERT_COLUMNS =
  "session_id, transport_id, model, created_at, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cache_write_5m_tokens, cache_write_1h_tokens, source_identity, cost_summary, agent_id";
const TOKEN_EVENT_INSERT_COLUMN_COUNT = 13;

async function loadReusableTokenEventTransportIdsAtMark(
  tx: Prisma.TransactionClient,
  sessionId: string,
  mark: string | null
): Promise<ReusableTokenEventTransportIds> {
  if (mark === null) {
    return buildReusableTokenEventTransportIds(sessionId, []);
  }
  const rows = await tx.$queryRawUnsafe<
    (StoredTokenEventIdentityRow & { source_identity: unknown })[]
  >(
    `SELECT transport_id, model, created_at, input_tokens, output_tokens,
            cache_read_tokens, cache_write_tokens, cache_write_5m_tokens,
            cache_write_1h_tokens, source_identity
       FROM token_events
      WHERE session_id = $1 AND created_at = $2 AND transport_id IS NOT NULL`,
    sessionId,
    mark
  );
  const storedSources = new Map(
    rows.map((row) => [
      row.transport_id,
      parseStoredTokenSourceIdentity(row.source_identity),
    ])
  );
  return {
    ...buildReusableTokenEventTransportIds(sessionId, rows),
    replays: (transportId, record) => {
      const stored = storedSources.get(transportId);
      const incoming = tokenSourceIdentitySchema.parse(
        record.sourceIdentity ?? legacyUnavailableSourceIdentity()
      );
      return (
        sourceIdentityMatchesReplay(stored, incoming) ||
        isOrderedSourceIdentityExtension(stored, incoming)
      );
    },
  };
}
