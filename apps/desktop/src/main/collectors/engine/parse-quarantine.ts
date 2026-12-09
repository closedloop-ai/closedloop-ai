import { z } from "zod";
import {
  type QuarantinedStageCounts,
  SourceTimeoutStage,
} from "../../../shared/ingest-quarantine-contract.js";
import type {
  IngestStorePort,
  IngestStoreSnapshot,
} from "./ingest-store-port.js";

const PERSIST_VERSION = 1;

export const DEFAULT_PARSE_QUARANTINE_MAX_ATTEMPTS = 3;

export type QuarantineFingerprint = {
  mtimeMs: number;
  size: number;
} | null;

export const IMPORT_QUARANTINE_COOLDOWN_MS = 6 * 60 * 60_000;

type QuarantineEntry = {
  attempts: number;
  quarantined: boolean;
  fingerprint: QuarantineFingerprint;
  stage: SourceTimeoutStage;
  quarantinedAt: number | null;
};

export type ParseQuarantine = {
  isQuarantined(source: string, fingerprint?: QuarantineFingerprint): boolean;
  hasEntry(source: string): boolean;
  recordFailure(
    source: string,
    fingerprint?: QuarantineFingerprint,
    stage?: SourceTimeoutStage
  ): boolean;
  clear(source: string): void;
  quarantinedCount(): number;
  quarantinedCountsByStage(): QuarantinedStageCounts;
  flush(): void;
  pruneTo(currentPaths: string[]): void;
  readonly persisted: boolean;
};

const quarantineFingerprintSchema = z
  .object({
    mtimeMs: z.number(),
    size: z.number().nonnegative(),
  })
  .nullish();

const quarantineEntrySchema = z.object({
  attempts: z.number().int().nonnegative(),
  fingerprint: quarantineFingerprintSchema,
  stage: z
    .enum([SourceTimeoutStage.Parse, SourceTimeoutStage.Import])
    .nullish(),
  quarantinedAt: z.number().nullish(),
});

function parseQuarantineEntry(value: unknown): QuarantineEntry | null {
  const parsed = quarantineEntrySchema.safeParse(value);
  if (!parsed.success) {
    return null;
  }
  return {
    attempts: parsed.data.attempts,
    quarantined: false,
    fingerprint: parsed.data.fingerprint ?? null,
    stage: parsed.data.stage ?? SourceTimeoutStage.Parse,
    quarantinedAt: parsed.data.quarantinedAt ?? null,
  };
}

function fingerprintsMatch(
  a: QuarantineFingerprint,
  b: QuarantineFingerprint
): boolean {
  if (a === null || b === null) {
    return true;
  }
  return a.mtimeMs === b.mtimeMs && a.size === b.size;
}

export function createParseQuarantine(
  options: {
    store?: IngestStorePort;
    maxAttempts?: number;
    now?: () => number;
    cooldownMs?: number;
  } = {}
): ParseQuarantine {
  const now = options.now ?? Date.now;
  const cooldownMs = options.cooldownMs ?? IMPORT_QUARANTINE_COOLDOWN_MS;
  const store = options.store ?? null;
  const maxAttempts = Math.max(
    1,
    Math.floor(options.maxAttempts ?? DEFAULT_PARSE_QUARANTINE_MAX_ATTEMPTS)
  );

  const entries = new Map<string, QuarantineEntry>();
  let dirty = false;

  const hydrated = store?.hydrated ?? null;
  const persistedEntries =
    hydrated?.version === PERSIST_VERSION ? hydrated.entries : undefined;
  if (persistedEntries) {
    for (const [key, value] of Object.entries(persistedEntries)) {
      const entry = parseQuarantineEntry(value);
      if (entry) {
        entry.quarantined = entry.attempts >= maxAttempts;
        entries.set(key, entry);
      }
    }
  }

  function isQuarantined(
    source: string,
    fingerprint?: QuarantineFingerprint
  ): boolean {
    const entry = entries.get(source);
    if (entry?.quarantined !== true) {
      return false;
    }
    if (
      fingerprint !== undefined &&
      !fingerprintsMatch(entry.fingerprint, fingerprint)
    ) {
      entries.delete(source);
      dirty = true;
      return false;
    }
    if (importCooldownElapsed(entry)) {
      entry.attempts = Math.max(0, maxAttempts - 1);
      entry.quarantined = false;
      entry.quarantinedAt = null;
      dirty = true;
      return false;
    }
    return true;
  }

  function importCooldownElapsed(entry: QuarantineEntry): boolean {
    return (
      entry.stage === SourceTimeoutStage.Import &&
      entry.quarantinedAt !== null &&
      now() - entry.quarantinedAt >= cooldownMs
    );
  }

  function hasEntry(source: string): boolean {
    return entries.has(source);
  }

  function recordFailure(
    source: string,
    fingerprint?: QuarantineFingerprint,
    stage: SourceTimeoutStage = SourceTimeoutStage.Parse
  ): boolean {
    const existing = entries.get(source);
    const carryOver =
      existing &&
      (fingerprint === undefined ||
        fingerprintsMatch(existing.fingerprint, fingerprint));
    const entry: QuarantineEntry = carryOver
      ? existing
      : {
          attempts: 0,
          quarantined: false,
          fingerprint: fingerprint ?? null,
          stage,
          quarantinedAt: null,
        };
    entry.attempts += 1;
    if (fingerprint !== undefined) {
      entry.fingerprint = fingerprint;
    }
    if (entry.stage !== SourceTimeoutStage.Parse) {
      entry.stage = stage;
    }
    const nowQuarantined = entry.attempts >= maxAttempts;
    entry.quarantined = nowQuarantined;
    entry.quarantinedAt = nowQuarantined ? now() : null;
    entries.set(source, entry);
    dirty = true;
    return nowQuarantined;
  }

  function clear(source: string): void {
    if (entries.delete(source)) {
      dirty = true;
    }
  }

  function quarantinedCountsByStage(): QuarantinedStageCounts {
    const counts = emptyStageCounts();
    for (const entry of entries.values()) {
      if (entry.quarantined) {
        counts[entry.stage] += 1;
      }
    }
    return counts;
  }

  function quarantinedCount(): number {
    return totalStageCounts(quarantinedCountsByStage());
  }

  function pruneTo(currentPaths: string[]): void {
    const keep = new Set(currentPaths);
    for (const key of entries.keys()) {
      if (!keep.has(key)) {
        entries.delete(key);
        dirty = true;
      }
    }
  }

  function flush(): void {
    if (!(store && dirty)) {
      return;
    }
    const snapshot: IngestStoreSnapshot = {
      version: PERSIST_VERSION,
      entries: {},
    };
    for (const [key, value] of entries) {
      snapshot.entries[key] = value;
    }
    const markRetryable = (): void => {
      dirty = true;
    };
    dirty = false;
    try {
      store
        .save(snapshot)
        .then((accepted) => {
          if (!accepted) {
            markRetryable();
          }
        })
        .catch(markRetryable);
    } catch {
      markRetryable();
    }
  }

  return {
    isQuarantined,
    hasEntry,
    recordFailure,
    clear,
    quarantinedCount,
    quarantinedCountsByStage,
    pruneTo,
    flush,
    persisted: store != null,
  };
}

export function quarantinedCountsByStage(
  stores: Iterable<ParseQuarantine>
): QuarantinedStageCounts {
  const counts = emptyStageCounts();
  for (const store of stores) {
    const storeCounts = store.quarantinedCountsByStage();
    for (const stage of Object.values(SourceTimeoutStage)) {
      counts[stage] += storeCounts[stage];
    }
  }
  return counts;
}

export function totalQuarantinedCount(
  stores: Iterable<ParseQuarantine>
): number {
  return totalStageCounts(quarantinedCountsByStage(stores));
}

function emptyStageCounts(): QuarantinedStageCounts {
  return { [SourceTimeoutStage.Parse]: 0, [SourceTimeoutStage.Import]: 0 };
}

function totalStageCounts(counts: QuarantinedStageCounts): number {
  let total = 0;
  for (const stage of Object.values(SourceTimeoutStage)) {
    total += counts[stage];
  }
  return total;
}
