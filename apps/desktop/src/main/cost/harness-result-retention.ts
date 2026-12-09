import { readFileSync } from "node:fs";
import Store from "electron-store";
import { z } from "zod";
import { gatewayLog } from "../logging/gateway-logger.js";
import { reportHarnessResultEnvelopesDropped } from "../telemetry/harness-result-envelopes-dropped-telemetry.js";
import { HarnessResultEnvelopeDropReason } from "../telemetry/telemetry-protocol.js";
import { resolveClaudeOutputPath } from "./token-usage.js";

export type RetainedHarnessResultEnvelope = {
  loopId: string;
  retainedAtMs: number;
  rawEnvelope: string;
};

export const HarnessResultRetentionStatus = {
  Retained: "retained",
  NoEnvelope: "no_envelope",
  CaptureMissing: "capture_missing",
  CaptureUnreadable: "capture_unreadable",
  RetentionFailed: "retention_failed",
} as const;
export type HarnessResultRetentionStatus =
  (typeof HarnessResultRetentionStatus)[keyof typeof HarnessResultRetentionStatus];

export type HarnessResultRetentionOutcome = {
  loopId: string;
  status: HarnessResultRetentionStatus;
  envelopeBytes: number;
  retainedEntries: number;
};

export type HarnessResultEnvelopeStoreOptions = {
  cwd?: string;
  name?: string;
  retentionDays?: number;
  maxEntries?: number;
  maxTotalBytes?: number;
  now?: () => number;
  reportDropped?: (input: {
    reason: HarnessResultEnvelopeDropReason;
    count: number;
  }) => void;
};

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const DEFAULT_RETENTION_DAYS = 90;
const DEFAULT_MAX_ENTRIES = 250;
const DEFAULT_MAX_TOTAL_BYTES = 32 * 1024 * 1024;
const RESULT_ENVELOPE_TYPE = "result";
const STORE_NAME = "desktop-harness-result-envelopes";
const TAG = "harness-result-retention";

type HarnessResultEnvelopeStoreSchema = {
  envelopes: RetainedHarnessResultEnvelope[];
};

const retainedHarnessResultEnvelopeSchema = z.object({
  loopId: z.string().min(1),
  retainedAtMs: z
    .number()
    .int()
    .min(0)
    .max(Number.MAX_SAFE_INTEGER)
    .refine(Number.isSafeInteger),
  rawEnvelope: z.string().min(1),
});

function sanitizeEnvelope(
  value: unknown
): RetainedHarnessResultEnvelope | null {
  const parsed = retainedHarnessResultEnvelopeSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function compareEnvelopes(
  a: RetainedHarnessResultEnvelope,
  b: RetainedHarnessResultEnvelope
): number {
  if (a.retainedAtMs !== b.retainedAtMs) {
    return b.retainedAtMs - a.retainedAtMs;
  }
  return a.loopId < b.loopId ? -1 : 1;
}

export class HarnessResultEnvelopeStore {
  private readonly store: Store<HarnessResultEnvelopeStoreSchema>;
  private readonly retentionDays: number;
  private readonly maxEntries: number;
  private readonly maxTotalBytes: number;
  private readonly now: () => number;
  private readonly reportDropped: (input: {
    reason: HarnessResultEnvelopeDropReason;
    count: number;
  }) => void;
  private envelopes: RetainedHarnessResultEnvelope[];

  constructor(options?: HarnessResultEnvelopeStoreOptions) {
    this.retentionDays = options?.retentionDays ?? DEFAULT_RETENTION_DAYS;
    this.maxEntries = options?.maxEntries ?? DEFAULT_MAX_ENTRIES;
    this.maxTotalBytes = options?.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES;
    this.now = options?.now ?? Date.now;
    this.reportDropped =
      options?.reportDropped ?? reportHarnessResultEnvelopesDropped;
    this.store = new Store<HarnessResultEnvelopeStoreSchema>({
      name: options?.name ?? STORE_NAME,
      cwd: options?.cwd,
      defaults: { envelopes: [] },
    });

    const persisted = this.store.get("envelopes", []);
    const raw = Array.isArray(persisted) ? persisted : [];
    const sanitized: RetainedHarnessResultEnvelope[] = [];
    let corruptRows = 0;
    for (const candidate of raw) {
      const clean = sanitizeEnvelope(candidate);
      if (clean) {
        sanitized.push(clean);
      } else {
        corruptRows += 1;
      }
    }
    if (corruptRows > 0) {
      this.reportCorruptRows(corruptRows);
    }
    const pruned = this.prune(sanitized);
    this.envelopes = pruned;
    if (pruned.length !== raw.length) {
      this.persist();
    }
  }

  retain(envelope: RetainedHarnessResultEnvelope): number {
    const clean = sanitizeEnvelope(envelope);
    if (!clean) {
      throw new Error("harness result envelope failed validation");
    }
    const kept = this.envelopes.filter((held) => held.loopId !== clean.loopId);
    kept.push(clean);
    const fresh = this.applyWindow(kept);
    const capped = this.applyCaps(fresh);
    this.envelopes = fresh.some((held) => held.loopId === clean.loopId)
      ? restoreCapEvicted(capped, clean)
      : capped;
    this.persist();
    return this.envelopes.length;
  }

  pruneExpired(): number {
    const before = this.envelopes.length;
    const pruned = this.prune(this.envelopes);
    const dropped = before - pruned.length;
    if (dropped > 0) {
      this.envelopes = pruned;
      this.persist();
    }
    return dropped;
  }

  list(): RetainedHarnessResultEnvelope[] {
    return [...this.envelopes].sort(compareEnvelopes);
  }

  getByLoopId(loopId: string): RetainedHarnessResultEnvelope | null {
    return this.envelopes.find((held) => held.loopId === loopId) ?? null;
  }

  clear(): void {
    this.envelopes = [];
    this.persist();
  }

  private prune(
    envelopes: RetainedHarnessResultEnvelope[]
  ): RetainedHarnessResultEnvelope[] {
    return this.applyCaps(this.applyWindow(envelopes));
  }

  private applyWindow(
    envelopes: RetainedHarnessResultEnvelope[]
  ): RetainedHarnessResultEnvelope[] {
    const cutoff = this.now() - this.retentionDays * MS_PER_DAY;
    return envelopes.filter((held) => held.retainedAtMs >= cutoff);
  }

  private applyCaps(
    envelopes: RetainedHarnessResultEnvelope[]
  ): RetainedHarnessResultEnvelope[] {
    const capped = [...envelopes]
      .sort(compareEnvelopes)
      .slice(0, this.maxEntries);

    const withinBudget: RetainedHarnessResultEnvelope[] = [];
    let bytes = 0;
    for (const held of capped) {
      const size = Buffer.byteLength(held.rawEnvelope, "utf-8");
      if (bytes + size > this.maxTotalBytes && withinBudget.length > 0) {
        break;
      }
      bytes += size;
      withinBudget.push(held);
    }
    return withinBudget;
  }

  private reportCorruptRows(count: number): void {
    try {
      this.reportDropped({
        reason: HarnessResultEnvelopeDropReason.CorruptPersistedRow,
        count,
      });
    } catch (error) {
      gatewayLog.warn(
        TAG,
        `corrupt-row report failed: ${error instanceof Error ? error.name : "non-error throw"}`
      );
    }
  }

  private persist(): void {
    this.store.set("envelopes", this.envelopes);
  }
}

function restoreCapEvicted(
  capped: RetainedHarnessResultEnvelope[],
  arrival: RetainedHarnessResultEnvelope
): RetainedHarnessResultEnvelope[] {
  if (capped.some((held) => held.loopId === arrival.loopId)) {
    return capped;
  }
  const restored = capped.slice(0, Math.max(0, capped.length - 1));
  restored.push(arrival);
  return restored.sort(compareEnvelopes);
}

let sharedStore: HarnessResultEnvelopeStore | null = null;

export function getSharedHarnessResultEnvelopeStore(): HarnessResultEnvelopeStore {
  sharedStore ??= new HarnessResultEnvelopeStore();
  return sharedStore;
}

export type HarnessResultRetentionDeps = {
  store?: HarnessResultEnvelopeStore;
  now?: () => number;
  fromByteOffset?: number;
};

export function findLastResultEnvelopeLine(content: string): string | null {
  let last: string | null = null;
  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length === 0) {
      continue;
    }
    let entry: unknown;
    try {
      entry = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (
      typeof entry === "object" &&
      entry !== null &&
      (entry as Record<string, unknown>).type === RESULT_ENVELOPE_TYPE
    ) {
      last = trimmed;
    }
  }
  return last;
}

export function retainHarnessResultEnvelope(
  claudeWorkDir: string,
  loopId: string,
  deps: HarnessResultRetentionDeps = {}
): HarnessResultRetentionOutcome {
  const now = deps.now ?? Date.now;
  let content: string;
  try {
    const outputFile = resolveClaudeOutputPath(claudeWorkDir);
    if (outputFile === null) {
      return unretained(loopId, HarnessResultRetentionStatus.CaptureMissing);
    }
    content = currentAttemptText(readFileSync(outputFile), deps.fromByteOffset);
  } catch {
    return unretained(loopId, HarnessResultRetentionStatus.CaptureUnreadable);
  }

  const rawEnvelope = findLastResultEnvelopeLine(content);
  if (rawEnvelope === null) {
    return unretained(loopId, HarnessResultRetentionStatus.NoEnvelope);
  }

  try {
    const retainedEntries = (
      deps.store ?? getSharedHarnessResultEnvelopeStore()
    ).retain({
      loopId,
      retainedAtMs: now(),
      rawEnvelope,
    });
    return {
      loopId,
      status: HarnessResultRetentionStatus.Retained,
      envelopeBytes: Buffer.byteLength(rawEnvelope, "utf-8"),
      retainedEntries,
    };
  } catch {
    return unretained(loopId, HarnessResultRetentionStatus.RetentionFailed);
  }
}

function unretained(
  loopId: string,
  status: HarnessResultRetentionStatus
): HarnessResultRetentionOutcome {
  return { loopId, status, envelopeBytes: 0, retainedEntries: 0 };
}

export function describeHarnessResultRetention(
  outcome: HarnessResultRetentionOutcome
): string {
  return `loopId=${outcome.loopId} harnessResultRetention status=${outcome.status} envelopeBytes=${outcome.envelopeBytes} retainedEntries=${outcome.retainedEntries}`;
}

function currentAttemptText(buffer: Buffer, fromByteOffset?: number): string {
  const offset =
    typeof fromByteOffset === "number" &&
    Number.isSafeInteger(fromByteOffset) &&
    fromByteOffset > 0
      ? fromByteOffset
      : 0;
  if (offset === 0 || offset > buffer.byteLength) {
    return buffer.toString("utf-8");
  }
  return buffer.subarray(offset).toString("utf-8");
}
