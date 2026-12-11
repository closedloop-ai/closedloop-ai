import { createHash } from "node:crypto";
import { stableStringify } from "@closedloop-ai/loops-api/stable-stringify";
import {
  type TokenSourceIdentity,
  TokenSourceIdentityAvailability,
} from "@repo/api/src/types/token-cost-provenance";
import type { NormalizedTokenRecord } from "../collectors/types.js";
import { tokenCountValue } from "./db-helpers.js";

export type TokenEventUsageCounts = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cacheWriteTtl?: {
    fiveM: number;
    oneH: number;
  };
};

export type LegacyTokenEventIdentity = {
  model: string;
  createdAt: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
};

export type StoredTokenEventIdentityRow = {
  transport_id: string | null;
  model: string;
  created_at: string;
  input_tokens: unknown;
  output_tokens: unknown;
  cache_read_tokens: unknown;
  cache_write_tokens: unknown;
  cache_write_5m_tokens: unknown;
  cache_write_1h_tokens: unknown;
};

export type ReusableTokenEventTransportIds = {
  idsByIdentity: Map<string, string[]>;
  identityByTransportId: Map<string, string>;
  replays?: (transportId: string, record: NormalizedTokenRecord) => boolean;
};

export function normalizeTokenEventRecord(
  record: NormalizedTokenRecord,
  context: string
): TokenEventUsageCounts {
  return {
    input: tokenCountValue(record.input, `${context}.input_tokens`),
    output: tokenCountValue(record.output, `${context}.output_tokens`),
    cacheRead: tokenCountValue(
      record.cacheRead,
      `${context}.cache_read_tokens`
    ),
    cacheWrite: tokenCountValue(
      record.cacheWrite,
      `${context}.cache_write_tokens`
    ),
    ...(record.cacheWriteTtl
      ? {
          cacheWriteTtl: {
            fiveM: tokenCountValue(
              record.cacheWriteTtl.fiveM,
              `${context}.cache_write_5m_tokens`
            ),
            oneH: tokenCountValue(
              record.cacheWriteTtl.oneH,
              `${context}.cache_write_1h_tokens`
            ),
          },
        }
      : {}),
  };
}

export function legacyTokenEventExternalId(
  sessionId: string,
  identity: LegacyTokenEventIdentity
): string {
  return createHash("sha256")
    .update(stableStringify({ sessionId, ...identity }))
    .digest("hex");
}

export function buildReusableTokenEventTransportIds(
  sessionId: string,
  rows: readonly StoredTokenEventIdentityRow[]
): ReusableTokenEventTransportIds {
  const idsByIdentity = new Map<string, Set<string>>();
  const identityByTransportId = new Map<string, string>();
  for (const row of rows) {
    const identityKey = persistenceIdentityKeyFromRow(row);
    const transportId =
      row.transport_id ??
      legacyTokenEventExternalId(sessionId, legacyIdentityFromRow(row));
    const ids = idsByIdentity.get(identityKey) ?? new Set<string>();
    ids.add(transportId);
    idsByIdentity.set(identityKey, ids);
    identityByTransportId.set(transportId, identityKey);
  }
  return {
    idsByIdentity: new Map(
      [...idsByIdentity].map(([identityKey, ids]) => [
        identityKey,
        [...ids].sort().reverse(),
      ])
    ),
    identityByTransportId,
  };
}

export function buildLegacyTokenEventIdentityCounts(
  sessionId: string,
  rows: readonly StoredTokenEventIdentityRow[]
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const externalId = legacyTokenEventExternalId(
      sessionId,
      legacyIdentityFromRow(row)
    );
    counts.set(externalId, (counts.get(externalId) ?? 0) + 1);
  }
  return counts;
}

export function consumeReusableTokenEventTransportId(
  reusableIds: ReusableTokenEventTransportIds,
  record: NormalizedTokenRecord,
  explicitTransportId: string | undefined
): string | undefined {
  const identityKey = persistenceIdentityKeyFromRecord(record);
  if (
    explicitTransportId !== undefined &&
    reusableIds.identityByTransportId.has(explicitTransportId) &&
    reusableIds.identityByTransportId.get(explicitTransportId) !== identityKey
  ) {
    throw new Error(
      `token event transport identity collision for ${explicitTransportId}`
    );
  }
  const ids = reusableIds.idsByIdentity.get(identityKey);
  if (ids === undefined) {
    return undefined;
  }
  if (explicitTransportId !== undefined) {
    const explicitIndex = ids.indexOf(explicitTransportId);
    if (explicitIndex >= 0) {
      const [transportId] = ids.splice(explicitIndex, 1);
      if (ids.length === 0) {
        reusableIds.idsByIdentity.delete(identityKey);
      }
      return transportId;
    }
  }
  const index = ids.findLastIndex(
    (transportId) => reusableIds.replays?.(transportId, record) ?? true
  );
  if (index < 0) {
    return undefined;
  }
  const [transportId] = ids.splice(index, 1);
  if (ids.length === 0) {
    reusableIds.idsByIdentity.delete(identityKey);
  }
  return transportId;
}

export function consumeLegacyTokenEventIdentity(
  counts: Map<string, number>,
  sessionId: string,
  record: NormalizedTokenRecord
): boolean {
  const externalId = legacyTokenEventExternalId(
    sessionId,
    legacyIdentityFromRecord(record)
  );
  const remaining = counts.get(externalId) ?? 0;
  if (remaining === 0) {
    return false;
  }
  if (remaining === 1) {
    counts.delete(externalId);
  } else {
    counts.set(externalId, remaining - 1);
  }
  return true;
}

export function nullableTokenCount(value: unknown): number | null {
  return value === null || value === undefined
    ? null
    : tokenCountValue(value, "token_events.replay.cache_write_ttl");
}

function legacyIdentityFromRecord(
  record: NormalizedTokenRecord
): LegacyTokenEventIdentity {
  const counts = normalizeTokenEventRecord(record, "token_events.legacy_id");
  return {
    model: record.model,
    createdAt: record.timestamp,
    inputTokens: counts.input,
    outputTokens: counts.output,
    cacheReadTokens: counts.cacheRead,
    cacheWriteTokens: counts.cacheWrite,
  };
}

function legacyIdentityFromRow(
  row: StoredTokenEventIdentityRow
): LegacyTokenEventIdentity {
  return {
    model: row.model,
    createdAt: row.created_at,
    inputTokens: tokenCountValue(
      row.input_tokens,
      "token_events.legacy_id.input"
    ),
    outputTokens: tokenCountValue(
      row.output_tokens,
      "token_events.legacy_id.output"
    ),
    cacheReadTokens: tokenCountValue(
      row.cache_read_tokens,
      "token_events.legacy_id.cache_read"
    ),
    cacheWriteTokens: tokenCountValue(
      row.cache_write_tokens,
      "token_events.legacy_id.cache_write"
    ),
  };
}

function persistenceIdentityKeyFromRecord(
  record: NormalizedTokenRecord
): string {
  const counts = normalizeTokenEventRecord(
    record,
    "token_events.persistence_identity"
  );
  return stableStringify({
    ...legacyIdentityFromRecord(record),
    cacheWriteFiveM: counts.cacheWriteTtl?.fiveM ?? null,
    cacheWriteOneH: counts.cacheWriteTtl?.oneH ?? null,
  });
}

function persistenceIdentityKeyFromRow(
  row: StoredTokenEventIdentityRow
): string {
  return stableStringify({
    ...legacyIdentityFromRow(row),
    cacheWriteFiveM: nullableTokenCount(row.cache_write_5m_tokens),
    cacheWriteOneH: nullableTokenCount(row.cache_write_1h_tokens),
  });
}

export type TransportIdBasis =
  | { occurrence: number }
  | { sourceScheme: string; sourceRecordId: string; sourceOccurrence: number };

export function transportIdBasis(
  record: NormalizedTokenRecord,
  sourceIdentity: TokenSourceIdentity,
  occurrence: number,
  sourceOccurrences: Map<string, number>
): TransportIdBasis {
  if (
    sourceIdentity.availability !== TokenSourceIdentityAvailability.Available
  ) {
    return { occurrence };
  }
  const [sourceRecordId] = sourceIdentity.sourceRecordIds;
  if (sourceRecordId === undefined) {
    return { occurrence };
  }
  const key = JSON.stringify([
    sourceIdentity.scheme,
    sourceRecordId,
    record.timestamp,
    record.model,
    record.input,
    record.output,
    record.cacheRead,
    record.cacheWrite,
    record.cacheWriteTtl ?? null,
  ]);
  const sourceOccurrence = sourceOccurrences.get(key) ?? 0;
  sourceOccurrences.set(key, sourceOccurrence + 1);
  return {
    sourceScheme: sourceIdentity.scheme,
    sourceRecordId,
    sourceOccurrence,
  };
}

export function generatedTransportId(
  sessionId: string,
  record: NormalizedTokenRecord,
  basis: TransportIdBasis
): string {
  const digest = createHash("sha256")
    .update(
      stableStringify({
        sessionId,
        ...basis,
        timestamp: record.timestamp,
        model: record.model,
        input: record.input,
        output: record.output,
        cacheRead: record.cacheRead,
        cacheWrite: record.cacheWrite,
        cacheWriteTtl: record.cacheWriteTtl ?? null,
      })
    )
    .digest("hex");
  return `token-event-${digest}`;
}
