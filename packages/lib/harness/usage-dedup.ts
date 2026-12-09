import {
  TOKEN_SOURCE_IDENTITY_MAX_IDENTIFIERS,
  type TokenSourceIdentity,
  TokenSourceIdentityAvailability,
  TokenSourceIdentityUnavailableReason,
  tokenSourceIdentitySchema,
} from "@repo/api/src/types/token-cost-provenance";
import { z } from "zod";
import { addStorageTokenCounts } from "./token-counts";
import type {
  CacheWriteTtl,
  NormalizedTokenCounts,
  NormalizedTokenRecord,
} from "./types";

export type UsageDedupEntry = {
  model: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cacheWriteTtl?: CacheWriteTtl;
  firstTs: string;
  subagentId?: string;
  sourceRecordIds: string[];
  overflowReplaySourceRecordIds: Set<string>;
  sourceIdentityUnavailableReason?: TokenSourceIdentityUnavailableReason;
};

export type RawCacheWriteTtl = {
  fiveM: unknown;
  oneH: unknown;
};

export function readRawCacheWriteTtl(
  cacheCreation: unknown
): RawCacheWriteTtl | undefined {
  if (
    typeof cacheCreation !== "object" ||
    cacheCreation === null ||
    Array.isArray(cacheCreation)
  ) {
    return undefined;
  }
  const record = cacheCreation as Record<string, unknown>;
  return {
    fiveM: record.ephemeral_5m_input_tokens,
    oneH: record.ephemeral_1h_input_tokens,
  };
}

export function accumulateCacheWriteTtl(
  target: { cacheWriteTtl?: CacheWriteTtl },
  source: CacheWriteTtl
): void {
  const agg = target.cacheWriteTtl ?? { fiveM: 0, oneH: 0 };
  agg.fiveM += source.fiveM;
  agg.oneH += source.oneH;
  target.cacheWriteTtl = agg;
}

export type UsageLineParams = {
  messageId: string | null;
  lineUuid: unknown;
  requestId: string | null;
  timestamp: string;
  rawTimestamp?: unknown;
  model: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cacheWriteTtlRaw?: RawCacheWriteTtl;
  subagentId?: string;
};

export function validateCacheWriteTtl(
  raw: RawCacheWriteTtl | undefined,
  cacheWrite: number
): CacheWriteTtl | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const { fiveM, oneH } = raw;
  if (
    typeof fiveM !== "number" ||
    !Number.isInteger(fiveM) ||
    fiveM < 0 ||
    typeof oneH !== "number" ||
    !Number.isInteger(oneH) ||
    oneH < 0 ||
    fiveM + oneH > cacheWrite
  ) {
    return undefined;
  }
  return { fiveM, oneH };
}

export function buildUsageDedupKey(
  messageId: string | null,
  lineUuid: string | null,
  requestId: string | null,
  timestamp: string
): string {
  return `${messageId ?? lineUuid ?? timestamp}|${requestId ?? ""}`;
}

export function recordUsageLine(
  map: Map<string, UsageDedupEntry>,
  params: UsageLineParams
): void {
  const dedupLineUuid =
    typeof params.lineUuid === "string" && params.lineUuid.length > 0
      ? params.lineUuid
      : null;
  const dedupKey = buildUsageDedupKey(
    params.messageId,
    dedupLineUuid,
    params.requestId,
    dedupIdentityTimestamp(params)
  );

  const cacheWriteTtl = validateCacheWriteTtl(
    params.cacheWriteTtlRaw,
    params.cacheWrite
  );

  const existing = map.get(dedupKey);
  if (existing) {
    const sourceIdentity = recordSourceIdentity(existing, params.lineUuid);
    if (sourceIdentity === "replay") {
      recordSubagentAttribution(existing, params.subagentId);
      return;
    }
    existing.input = params.input;
    existing.output = params.output;
    existing.cacheRead = params.cacheRead;
    existing.cacheWrite = params.cacheWrite;
    existing.cacheWriteTtl = cacheWriteTtl;
    recordSubagentAttribution(existing, params.subagentId);
  } else {
    const sourceIdentityState = initialSourceIdentityState(params.lineUuid);
    map.set(dedupKey, {
      model: params.model,
      input: params.input,
      output: params.output,
      cacheRead: params.cacheRead,
      cacheWrite: params.cacheWrite,
      cacheWriteTtl,
      firstTs: params.timestamp,
      ...sourceIdentityState,
      ...(params.subagentId === undefined
        ? {}
        : { subagentId: params.subagentId }),
    });
  }
}

export function buildUsageTokenRecord(
  entry: UsageDedupEntry
): NormalizedTokenRecord | null {
  if (!entry.firstTs) {
    return null;
  }
  return {
    timestamp: entry.firstTs,
    model: entry.model,
    input: entry.input,
    output: entry.output,
    cacheRead: entry.cacheRead,
    cacheWrite: entry.cacheWrite,
    ...(entry.cacheWriteTtl
      ? { cacheWriteTtl: { ...entry.cacheWriteTtl } }
      : {}),
    sourceIdentity: buildSourceIdentity(entry),
    ...(entry.subagentId === undefined ? {} : { subagentId: entry.subagentId }),
  };
}

export function foldDedupMap(map: Map<string, UsageDedupEntry>): {
  tokensByModel: Record<string, NormalizedTokenCounts>;
  tokenSeries: NormalizedTokenRecord[];
} {
  const tokensByModel: Record<string, NormalizedTokenCounts> =
    Object.create(null);
  const tokenSeries: NormalizedTokenRecord[] = [];
  for (const entry of map.values()) {
    const counts = ensureModelCounts(tokensByModel, entry.model);
    counts.input = addStorageTokenCounts(
      counts.input,
      entry.input,
      "input_tokens"
    );
    counts.output = addStorageTokenCounts(
      counts.output,
      entry.output,
      "output_tokens"
    );
    counts.cacheRead = addStorageTokenCounts(
      counts.cacheRead,
      entry.cacheRead,
      "cache_read_input_tokens"
    );
    counts.cacheWrite = addStorageTokenCounts(
      counts.cacheWrite,
      entry.cacheWrite,
      "cache_creation_input_tokens"
    );
    if (entry.cacheWriteTtl) {
      accumulateCacheWriteTtl(counts, entry.cacheWriteTtl);
    }

    const record = buildUsageTokenRecord(entry);
    if (record) {
      tokenSeries.push(record);
    }
  }
  return { tokensByModel: { ...tokensByModel }, tokenSeries };
}

export function takeUnfoldedUsage(
  map: Map<string, UsageDedupEntry>,
  foldedKeys: Set<string>
): Map<string, UsageDedupEntry> {
  const unfolded = new Map<string, UsageDedupEntry>();
  for (const [key, entry] of map) {
    if (foldedKeys.has(key)) {
      continue;
    }
    foldedKeys.add(key);
    unfolded.set(key, entry);
  }
  return unfolded;
}

function recordSourceIdentity(
  entry: UsageDedupEntry,
  lineUuid: unknown
): "recorded" | "replay" {
  const parsedUuid = claudeTranscriptEntryUuidSchema.safeParse(lineUuid);
  if (!parsedUuid.success) {
    entry.sourceIdentityUnavailableReason =
      lineUuid === undefined
        ? (entry.sourceIdentityUnavailableReason ??
          TokenSourceIdentityUnavailableReason.MissingSourceRecordId)
        : TokenSourceIdentityUnavailableReason.Malformed;
    return "recorded";
  }
  if (
    entry.sourceRecordIds.includes(parsedUuid.data) ||
    entry.overflowReplaySourceRecordIds.has(parsedUuid.data)
  ) {
    return "replay";
  }
  if (entry.sourceRecordIds.length < TOKEN_SOURCE_IDENTITY_MAX_IDENTIFIERS) {
    entry.sourceRecordIds.push(parsedUuid.data);
  } else {
    entry.sourceIdentityUnavailableReason =
      TokenSourceIdentityUnavailableReason.Malformed;
    rememberOverflowReplayIdentity(
      entry.overflowReplaySourceRecordIds,
      parsedUuid.data
    );
  }
  return "recorded";
}

function initialSourceIdentityState(
  lineUuid: unknown
): Pick<
  UsageDedupEntry,
  | "sourceRecordIds"
  | "overflowReplaySourceRecordIds"
  | "sourceIdentityUnavailableReason"
> {
  const parsedUuid = claudeTranscriptEntryUuidSchema.safeParse(lineUuid);
  if (parsedUuid.success) {
    return {
      sourceRecordIds: [parsedUuid.data],
      overflowReplaySourceRecordIds: new Set(),
    };
  }
  return {
    sourceRecordIds: [],
    overflowReplaySourceRecordIds: new Set(),
    sourceIdentityUnavailableReason:
      lineUuid === undefined
        ? TokenSourceIdentityUnavailableReason.MissingSourceRecordId
        : TokenSourceIdentityUnavailableReason.Malformed,
  };
}

function rememberOverflowReplayIdentity(
  identities: Set<string>,
  sourceRecordId: string
): void {
  identities.add(sourceRecordId);
  if (identities.size <= MAX_OVERFLOW_REPLAY_SOURCE_IDENTITIES) {
    return;
  }
  const oldest = identities.values().next().value;
  if (oldest !== undefined) {
    identities.delete(oldest);
  }
}

function buildSourceIdentity(entry: UsageDedupEntry): TokenSourceIdentity {
  if (entry.sourceIdentityUnavailableReason !== undefined) {
    return {
      availability: TokenSourceIdentityAvailability.Unavailable,
      reason: entry.sourceIdentityUnavailableReason,
    };
  }
  return tokenSourceIdentitySchema.parse({
    availability: TokenSourceIdentityAvailability.Available,
    scheme: claudeTranscriptEntryUuidScheme,
    sourceRecordIds: [...entry.sourceRecordIds],
  });
}

function recordSubagentAttribution(
  entry: UsageDedupEntry,
  subagentId: string | undefined
): void {
  if (subagentId === undefined) {
    entry.subagentId = undefined;
  } else if (entry.subagentId !== undefined) {
    entry.subagentId = subagentId;
  }
}

export const claudeTranscriptEntryUuidScheme =
  "claude.transcript.entry.uuid" as const;

const claudeTranscriptEntryUuidSchema = z.uuid();
const MAX_OVERFLOW_REPLAY_SOURCE_IDENTITIES = 64;

export function mergeFoldedUsage(
  target: {
    tokensByModel: Record<string, NormalizedTokenCounts>;
    tokenSeries: NormalizedTokenRecord[];
  },
  source: {
    tokensByModel: Record<string, NormalizedTokenCounts>;
    tokenSeries: NormalizedTokenRecord[];
  }
): void {
  for (const [model, counts] of Object.entries(source.tokensByModel)) {
    const targetCounts = ensureModelCounts(target.tokensByModel, model);
    targetCounts.input = addStorageTokenCounts(
      targetCounts.input,
      counts.input,
      "input_tokens"
    );
    targetCounts.output = addStorageTokenCounts(
      targetCounts.output,
      counts.output,
      "output_tokens"
    );
    targetCounts.cacheRead = addStorageTokenCounts(
      targetCounts.cacheRead,
      counts.cacheRead,
      "cache_read_input_tokens"
    );
    targetCounts.cacheWrite = addStorageTokenCounts(
      targetCounts.cacheWrite,
      counts.cacheWrite,
      "cache_creation_input_tokens"
    );
    if (counts.cacheWriteTtl) {
      accumulateCacheWriteTtl(targetCounts, counts.cacheWriteTtl);
    }
  }
  target.tokenSeries.push(...source.tokenSeries);
}

function dedupIdentityTimestamp(params: UsageLineParams): string {
  if (params.timestamp.length > 0) {
    return params.timestamp;
  }
  const raw = params.rawTimestamp;
  if (typeof raw === "string" && raw.length > 0) {
    return raw;
  }
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return String(raw);
  }
  return "";
}

function ensureModelCounts(
  tokensByModel: Record<string, NormalizedTokenCounts>,
  model: string
): NormalizedTokenCounts {
  if (!Object.hasOwn(tokensByModel, model)) {
    Object.defineProperty(tokensByModel, model, {
      value: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }
  return tokensByModel[model];
}
