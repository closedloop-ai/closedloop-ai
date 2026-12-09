import { closeSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { BoundedMap } from "@repo/lib/bounded-map";
import { isForkReplayedRecord } from "@repo/lib/harness/claude/fork-replay";
import { toIso } from "@repo/lib/harness/parser-utils";
import type {
  CacheWriteTtl,
  NormalizedTokenRecord,
} from "@repo/lib/harness/types";
import {
  accumulateCacheWriteTtl,
  buildUsageTokenRecord,
  readRawCacheWriteTtl,
  recordUsageLine,
  type UsageDedupEntry,
} from "../collectors/engine/usage-dedup.js";
import { TRANSCRIPT_MAX_READ_BYTES } from "../collectors/parsing/transcript-read-limit.js";
import {
  addStorageTokenCounts,
  readStorageTokenCount,
} from "../cost/token-counts.js";
import { hasTrailingUnrecoveredApiError } from "./trailing-api-error.js";

const TRANSCRIPT_CACHE_MAX = 200;
const LARGE_FILE_SIZE_BYTES = TRANSCRIPT_MAX_READ_BYTES;

type CacheEntry = {
  mtimeMs: number;
  fileSize: number;
  dedupMap: Map<string, UsageDedupEntry>;
  latestModel: string | null;
  compactionCount: number;
  latestApiErrorTs: string | null;
  latestAssistantTs: string | null;
  forkSkip: TranscriptForkSkip | undefined;
};

export type TranscriptForkSkip = {
  readonly replayed: ReadonlySet<string> | undefined;
};

export type TranscriptTokenCounts = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cacheWriteTtl?: CacheWriteTtl;
};

export type TranscriptTokenRecord = NormalizedTokenRecord;

export type TranscriptExtract = {
  tokensByModel: Map<string, TranscriptTokenCounts>;
  latestModel: string | null;
  compactionCount: number;
  records: TranscriptTokenRecord[];
  hasTrailingApiError: boolean;
};

type UsageRecord = {
  input_tokens?: unknown;
  output_tokens?: unknown;
  cache_read_input_tokens?: unknown;
  cache_creation_input_tokens?: unknown;
  cache_creation?: unknown;
};

function asUsage(value: unknown): UsageRecord | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  return value as UsageRecord;
}

export function extractTranscriptTokens(
  transcriptPath: string,
  forkSkip?: TranscriptForkSkip
): TranscriptExtract | null {
  try {
    if (statSync(transcriptPath).size > LARGE_FILE_SIZE_BYTES) {
      return null;
    }
  } catch {
    return null;
  }
  let content: string;
  try {
    content = readFileSync(transcriptPath, "utf-8");
  } catch {
    return null;
  }

  const dedupMap = new Map<string, UsageDedupEntry>();
  const result = processLinesIntoMap(content, dedupMap, null, 0, forkSkip);
  return buildExtractFromDedupMap(
    dedupMap,
    result.latestModel,
    result.compactionCount,
    result.latestApiErrorTs,
    result.latestAssistantTs
  );
}

function buildExtractFromDedupMap(
  dedupMap: Map<string, UsageDedupEntry>,
  latestModel: string | null,
  compactionCount: number,
  latestApiErrorTs: string | null = null,
  latestAssistantTs: string | null = null
): TranscriptExtract {
  const tokensByModel = new Map<string, TranscriptTokenCounts>();
  const records: TranscriptTokenRecord[] = [];
  for (const entry of dedupMap.values()) {
    const existing = tokensByModel.get(entry.model);
    if (existing) {
      existing.input = addStorageTokenCounts(
        existing.input,
        entry.input,
        "input_tokens"
      );
      existing.output = addStorageTokenCounts(
        existing.output,
        entry.output,
        "output_tokens"
      );
      existing.cacheRead = addStorageTokenCounts(
        existing.cacheRead,
        entry.cacheRead,
        "cache_read_input_tokens"
      );
      existing.cacheWrite = addStorageTokenCounts(
        existing.cacheWrite,
        entry.cacheWrite,
        "cache_creation_input_tokens"
      );
      if (entry.cacheWriteTtl) {
        accumulateCacheWriteTtl(existing, entry.cacheWriteTtl);
      }
    } else {
      tokensByModel.set(entry.model, {
        input: entry.input,
        output: entry.output,
        cacheRead: entry.cacheRead,
        cacheWrite: entry.cacheWrite,
        ...(entry.cacheWriteTtl
          ? { cacheWriteTtl: { ...entry.cacheWriteTtl } }
          : {}),
      });
    }
    const record = buildUsageTokenRecord(entry);
    if (record) {
      records.push(record);
    }
  }
  return {
    tokensByModel,
    latestModel,
    compactionCount,
    records,
    hasTrailingApiError: hasTrailingUnrecoveredApiError(
      latestApiErrorTs,
      latestAssistantTs
    ),
  };
}

function readFileRangeSync(path: string, start: number, end: number): string {
  const fd = openSync(path, "r");
  try {
    const length = end - start;
    if (length <= 0) {
      return "";
    }
    const buffer = Buffer.alloc(length);
    readSync(fd, buffer, 0, length, start);
    const lastNewline = buffer.lastIndexOf(0x0a);
    if (lastNewline < 0) {
      return "";
    }
    return buffer.toString("utf-8", 0, lastNewline + 1);
  } finally {
    closeSync(fd);
  }
}

function processLinesIntoMap(
  content: string,
  dedupMap: Map<string, UsageDedupEntry>,
  initialModel: string | null,
  initialCompactionCount: number,
  forkSkip: TranscriptForkSkip | undefined,
  initialApiErrorTs: string | null = null,
  initialAssistantTs: string | null = null
): {
  latestModel: string | null;
  compactionCount: number;
  latestApiErrorTs: string | null;
  latestAssistantTs: string | null;
} {
  let modelOut = initialModel;
  let compactionOut = initialCompactionCount;
  let apiErrorTs = initialApiErrorTs;
  let assistantTs = initialAssistantTs;
  for (const line of content.split("\n")) {
    if (!line.trim()) {
      continue;
    }
    let entry: Record<string, unknown>;
    try {
      entry = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (isReplayedEntry(entry, forkSkip)) {
      continue;
    }

    if (entry.isCompactSummary === true) {
      compactionOut += 1;
    }

    const message =
      (entry.message as Record<string, unknown> | undefined) ?? entry;

    if (
      entry.isApiErrorMessage === true ||
      (message.type === "error" && message.error != null)
    ) {
      const ts = toIso(entry.timestamp);
      if (ts && (!apiErrorTs || ts > apiErrorTs)) {
        apiErrorTs = ts;
      }
    }

    const model =
      typeof message.model === "string" && message.model.length > 0
        ? message.model
        : undefined;
    const usage = asUsage(message.usage);
    if (!model || model === "<synthetic>" || !usage) {
      continue;
    }

    modelOut = model;

    const ts = toIso(entry.timestamp);
    if (ts && (!assistantTs || ts > assistantTs)) {
      assistantTs = ts;
    }

    const messageId =
      typeof message.id === "string" && message.id.length > 0
        ? message.id
        : null;
    const requestId =
      typeof entry.requestId === "string" && entry.requestId.length > 0
        ? entry.requestId
        : null;

    const cacheWriteTtlRaw = readRawCacheWriteTtl(usage.cache_creation);
    recordUsageLine(dedupMap, {
      messageId,
      lineUuid: entry.uuid,
      requestId,
      timestamp: ts ?? "",
      model,
      input: readUsageCount(usage.input_tokens, "input_tokens"),
      output: readUsageCount(usage.output_tokens, "output_tokens"),
      cacheRead: readUsageCount(
        usage.cache_read_input_tokens,
        "cache_read_input_tokens"
      ),
      cacheWrite: readUsageCount(
        usage.cache_creation_input_tokens,
        "cache_creation_input_tokens"
      ),
      ...(cacheWriteTtlRaw ? { cacheWriteTtlRaw } : {}),
    });
  }

  return {
    latestModel: modelOut,
    compactionCount: compactionOut,
    latestApiErrorTs: apiErrorTs,
    latestAssistantTs: assistantTs,
  };
}

export function createTranscriptCache(): (
  path: string,
  forkSkip?: TranscriptForkSkip
) => TranscriptExtract | null {
  const cache = new BoundedMap<string, CacheEntry>(TRANSCRIPT_CACHE_MAX);

  return (path: string, forkSkip?: TranscriptForkSkip) => {
    let st: ReturnType<typeof getFileStat>;
    try {
      st = statSync(path);
    } catch {
      return null;
    }

    const hit = cache.get(path);
    const cached =
      hit && sameForkSkip(hit.forkSkip, forkSkip) ? hit : undefined;

    if (st.size > LARGE_FILE_SIZE_BYTES) {
      if (hit) {
        cache.delete(path);
      }
      return null;
    }

    if (
      cached &&
      cached.mtimeMs === st.mtimeMs &&
      cached.fileSize === st.size
    ) {
      cache.set(path, cached);
      return buildExtractFromDedupMap(
        cached.dedupMap,
        cached.latestModel,
        cached.compactionCount,
        cached.latestApiErrorTs,
        cached.latestAssistantTs
      );
    }

    if (cached && cached.mtimeMs === st.mtimeMs && st.size > cached.fileSize) {
      const newBytes = readFileRangeSync(path, cached.fileSize, st.size);
      if (newBytes.length > 0) {
        const result = processLinesIntoMap(
          newBytes,
          cached.dedupMap,
          cached.latestModel,
          cached.compactionCount,
          forkSkip,
          cached.latestApiErrorTs,
          cached.latestAssistantTs
        );
        cached.latestModel = result.latestModel;
        cached.compactionCount = result.compactionCount;
        cached.latestApiErrorTs = result.latestApiErrorTs;
        cached.latestAssistantTs = result.latestAssistantTs;
      }
      cached.fileSize = st.size;
      cache.set(path, cached);
      return buildExtractFromDedupMap(
        cached.dedupMap,
        cached.latestModel,
        cached.compactionCount,
        cached.latestApiErrorTs,
        cached.latestAssistantTs
      );
    }

    let content: string;
    try {
      content = readFileSync(path, "utf-8");
    } catch {
      const removed = cache.get(path);
      if (removed) {
        cache.delete(path);
      }
      return null;
    }

    const dedupMap = new Map<string, UsageDedupEntry>();
    const result = processLinesIntoMap(content, dedupMap, null, 0, forkSkip);

    const entry: CacheEntry = {
      mtimeMs: st.mtimeMs,
      fileSize: st.size,
      dedupMap,
      latestModel: result.latestModel,
      compactionCount: result.compactionCount,
      latestApiErrorTs: result.latestApiErrorTs,
      latestAssistantTs: result.latestAssistantTs,
      forkSkip,
    };

    cache.set(path, entry);

    return buildExtractFromDedupMap(
      dedupMap,
      result.latestModel,
      result.compactionCount,
      result.latestApiErrorTs,
      result.latestAssistantTs
    );
  };
}

function getFileStat(path: string): { size: number; mtimeMs: number } | null {
  try {
    const st = statSync(path);
    return { size: st.size, mtimeMs: st.mtimeMs };
  } catch {
    return null;
  }
}

function readUsageCount(value: unknown, fieldName: string): number {
  return readStorageTokenCount(value, `transcript.${fieldName}`);
}

function isReplayedEntry(
  entry: Record<string, unknown>,
  forkSkip: TranscriptForkSkip | undefined
): boolean {
  if (forkSkip === undefined) {
    return false;
  }
  const replayed = forkSkip.replayed;
  return (
    isForkReplayedRecord(entry) ||
    (replayed !== undefined &&
      typeof entry.uuid === "string" &&
      replayed.has(entry.uuid))
  );
}

function sameForkSkip(
  left: TranscriptForkSkip | undefined,
  right: TranscriptForkSkip | undefined
): boolean {
  return left === undefined || right === undefined
    ? left === right
    : left.replayed === right.replayed;
}
