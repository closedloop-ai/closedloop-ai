import type { SyncReason } from "@closedloop-ai/telemetry-contract/sync";
import type { SyncedComponent } from "@repo/api/src/types/agent-session";
import { exponentialBackoffMs } from "../../shared/exponential-backoff.js";
import type { TransitionLogger } from "../diagnostics/component-sync-diagnostics.js";
import { errorMessage } from "../diagnostics/component-sync-diagnostics.js";
import { gatewayLog } from "../logging/gateway-logger.js";
import type { ComponentDeadLetterRecord } from "./agent-component-dead-letter-persistence.js";

export type ComponentSyncCursorPosition = {
  watermark: string | null;
  lastId: string | null;
};

type ComponentCursorRowLike = {
  id: string;
  last_seen_at: string | null;

  cursor_key?: string;
};

export type AdvanceCursorPersist = (
  sourceKey: string,
  state: {
    observedTopUpdatedAt: string;
    observedIdsAtTopUpdatedAt: string[];
    deadLetteredIds: string[];

    deadLetterAttempts?: ComponentDeadLetterRecord[];
  }
) => unknown;

export const ComponentCursorPersistOutcome = {
  Persisted: "persisted",

  Unavailable: "unavailable",

  Failed: "failed",

  Unchanged: "unchanged",
} as const;
export type ComponentCursorPersistOutcome =
  (typeof ComponentCursorPersistOutcome)[keyof typeof ComponentCursorPersistOutcome];

export type ComponentCursorPersistObserver = (
  outcome: ComponentCursorPersistOutcome,
  error?: unknown
) => void;

export type ComponentCursorPersistPosition = {
  watermark: string;
  lastId: string;

  deadLetters: readonly ComponentDeadLetterRecord[];
};

export const COMPONENT_DEAD_LETTER_FAILURE_THRESHOLD = 3 as const;

export const COMPONENT_DEAD_LETTER_RETRY_BASE_MS = 5 * 60 * 1000;

export const COMPONENT_DEAD_LETTER_RETRY_MAX_MS = 24 * 60 * 60 * 1000;

/** After this many failed re-attempts of the SAME dead-lettered id, it is
 * QUARANTINED (parked): no longer auto-retried this process lifetime, so a truly
 * poison row cannot spin forever. It still re-syncs on its next natural change or
 * a cold restart — nothing is hard-dropped. */
export const COMPONENT_DEAD_LETTER_MAX_ATTEMPTS = 5 as const;

export const COMPONENT_MAX_DEAD_LETTERED_IDS = 1000 as const;

const BOUNDARY_KEY_SEPARATOR = "\u0000";

export function buildComponentBoundaryKey(
  sinceTs: string,
  sinceId: string
): string {
  return `${sinceTs}${BOUNDARY_KEY_SEPARATOR}${sinceId}`;
}

export function componentDeadLetterRetryDelayMs(attempts: number): number {
  return exponentialBackoffMs(
    attempts,
    COMPONENT_DEAD_LETTER_RETRY_BASE_MS,
    COMPONENT_DEAD_LETTER_RETRY_MAX_MS
  );
}

type DeadLetterEntry = {
  retryAfterMs: number;
  attempts: number;
  quarantined: boolean;

  redrivable: boolean;
};

export class ComponentSyncDeadLetterTracker {
  private readonly boundaryFailures = new Map<string, number>();

  private readonly deadLettered = new Map<string, DeadLetterEntry>();

  private refusals = 0;

  private mutations = 0;

  recordBatchFailure(
    boundaryKey: string,
    batchIds: readonly string[],
    nowMs: number,
    tombstonedIds?: ReadonlySet<string>
  ): boolean {
    const next = (this.boundaryFailures.get(boundaryKey) ?? 0) + 1;
    if (next < COMPONENT_DEAD_LETTER_FAILURE_THRESHOLD) {
      this.boundaryFailures.set(boundaryKey, next);
      return false;
    }

    this.boundaryFailures.delete(boundaryKey);
    let admittedAll = true;
    for (const id of batchIds) {
      const admitted = this.enqueueDeadLetter(
        id,
        nowMs,
        0,
        tombstonedIds?.has(id) !== true
      );
      admittedAll = admittedAll && admitted;
    }
    return admittedAll;
  }

  clearBoundary(boundaryKey: string): void {
    this.boundaryFailures.delete(boundaryKey);
  }

  takeDueDeadLetters(nowMs: number, limit: number): string[] {
    const due: string[] = [];
    for (const [id, entry] of this.deadLettered) {
      if (due.length >= limit) {
        break;
      }
      if (!entry.quarantined && entry.retryAfterMs <= nowMs) {
        due.push(id);
      }
    }
    return due;
  }

  /**
   * Record the outcome of a dead-letter re-attempt for `ids`. On success the ids
   * leave the dead-letter set (they reached the cloud). On failure each id's
   * attempt count and backoff advance; once an id reaches
   * {@link COMPONENT_DEAD_LETTER_MAX_ATTEMPTS} it is QUARANTINED (parked, no
   * longer auto-retried) rather than spinning forever.
   */
  noteReattemptResult(
    ids: readonly string[],
    succeeded: boolean,
    nowMs: number
  ): void {
    for (const id of ids) {
      if (succeeded) {
        if (this.deadLettered.delete(id)) {
          this.mutations += 1;
        }
        continue;
      }
      const entry = this.deadLettered.get(id);
      if (!entry) {
        continue;
      }
      entry.attempts += 1;
      this.mutations += 1;
      if (entry.attempts >= COMPONENT_DEAD_LETTER_MAX_ATTEMPTS) {
        entry.quarantined = true;

        entry.retryAfterMs = Number.POSITIVE_INFINITY;
      } else {
        entry.retryAfterMs =
          nowMs + componentDeadLetterRetryDelayMs(entry.attempts);
      }
    }
  }

  /**
   * ISS-11446: hand rows no cursor can reach to the re-drive path, due now, as
   * re-drivable: the sweep re-hands an evicted row, so a cap full of failing
   * swept rows cannot stall the lane (tamsinb review). Only a `changedIds`
   * entry leaves quarantine; a refresh keeps it. Returns the admitted ids.
   */
  admitForRedrive(
    ids: readonly string[],
    nowMs: number,
    changedIds: ReadonlySet<string>
  ): string[] {
    return ids.filter((id) => {
      const existing = this.deadLettered.get(id);
      if (existing?.quarantined && changedIds.has(id)) {
        existing.quarantined = false;
        existing.attempts = 0;
        existing.retryAfterMs = nowMs;
        this.mutations += 1;
      }
      return this.enqueueDeadLetter(id, nowMs, 0, true);
    });
  }

  get size(): number {
    return this.deadLettered.size;
  }

  get refusedAdmissions(): number {
    return this.refusals;
  }

  get revision(): number {
    return this.mutations;
  }

  deadLetterState(): ComponentDeadLetterRecord[] {
    return [...this.deadLettered].map(([id, entry]) => ({
      id,
      attempts: entry.attempts,
      tombstoned: !entry.redrivable,

      ...(Number.isFinite(entry.retryAfterMs)
        ? { retryAfterEpochMs: entry.retryAfterMs }
        : {}),
    }));
  }

  seedDeadLetters(
    ids: readonly string[],
    nowMs: number,
    records?: readonly ComponentDeadLetterRecord[],
    recordsWereDropped = false
  ): void {
    const byId = new Map(
      (Array.isArray(records) ? records : []).map((record) => [
        record.id,
        record,
      ])
    );
    for (const id of ids) {
      const record = byId.get(id);
      this.enqueueDeadLetter(
        id,
        nowMs,
        record?.attempts ?? 0,

        record ? record.tombstoned !== true : !recordsWereDropped,
        record?.retryAfterEpochMs
      );
    }
  }

  hasDueDeadLetters(nowMs: number): boolean {
    for (const entry of this.deadLettered.values()) {
      if (!entry.quarantined && entry.retryAfterMs <= nowMs) {
        return true;
      }
    }
    return false;
  }

  clear(): void {
    this.boundaryFailures.clear();
    if (this.deadLettered.size > 0) {
      this.deadLettered.clear();
      this.mutations += 1;
    }
  }

  private enqueueDeadLetter(
    id: string,
    nowMs: number,
    attempts: number,
    redrivable: boolean,
    retryAfterEpochMs?: number
  ): boolean {
    const existing = this.deadLettered.get(id);
    if (existing) {
      if (!redrivable) {
        existing.redrivable = false;
        this.mutations += 1;
      }
      return true;
    }
    if (
      this.deadLettered.size >= COMPONENT_MAX_DEAD_LETTERED_IDS &&
      !this.evictForAdmission()
    ) {
      this.refusals += 1;
      return false;
    }
    this.deadLettered.set(id, {
      retryAfterMs: resumedRetryAfterMs(nowMs, attempts, retryAfterEpochMs),
      attempts,
      quarantined: false,
      redrivable,
    });
    this.mutations += 1;
    return true;
  }

  private evictForAdmission(): boolean {
    for (const [id, entry] of this.deadLettered) {
      if (entry.redrivable) {
        this.deadLettered.delete(id);
        return true;
      }
    }
    return false;
  }
}

export const ComponentSendFailureOutcome = {
  DeadLettered: "dead-lettered",
  RetryInPlace: "retry-in-place",
} as const;
export type ComponentSendFailureOutcome =
  (typeof ComponentSendFailureOutcome)[keyof typeof ComponentSendFailureOutcome];

export const ComponentSyncSendOutcome = {
  Accepted: "accepted",
  LaneFailure: "lane-failure",
  BatchRejected: "batch-rejected",
} as const;
export type ComponentSyncSendOutcome =
  (typeof ComponentSyncSendOutcome)[keyof typeof ComponentSyncSendOutcome];

export type ComponentSyncSendResult = {
  outcome: ComponentSyncSendOutcome;
  firstUnsentChunkIndex: number | null;
  chunkCount: number;

  reason?: SyncReason;

  retryAfterMs?: number;
};

export type ComponentSendFailureDeps = {
  tracker: ComponentSyncDeadLetterTracker;

  boundaryKey: string;

  batchIds: readonly string[];

  tombstonedIds?: ReadonlySet<string>;

  componentCount: number;

  canAdvance: boolean;
  diag: TransitionLogger;
};

export function handleComponentSendFailure(
  deps: ComponentSendFailureDeps
): ComponentSendFailureOutcome {
  const {
    tracker,
    boundaryKey,
    batchIds,
    tombstonedIds,
    componentCount,
    canAdvance,
    diag,
  } = deps;
  const refusalsBefore = tracker.refusedAdmissions;
  const deadLettered = tracker.recordBatchFailure(
    boundaryKey,
    batchIds,
    Date.now(),
    tombstonedIds
  );

  const refused = tracker.refusedAdmissions - refusalsBefore;
  if (refused > 0) {
    diag.note(
      "warn",
      "dead-letter-cap-refused",
      `dead-letter set is at its ${COMPONENT_MAX_DEAD_LETTERED_IDS}-entry cap and holds only rows nothing else can re-drive; ${refused} component id(s) could not be tracked, so the cursor is HELD here rather than advancing past them`
    );
  }

  if (deadLettered && canAdvance) {
    diag.note(
      "warn",
      "batch-dead-lettered",
      `dead-lettered ${batchIds.length} component(s) after repeated send failures; advancing past them so the lane drains — they will be re-attempted once the lane is otherwise empty`
    );
    return ComponentSendFailureOutcome.DeadLettered;
  }
  diag.note(
    "warn",
    "not-accepted",
    `sendComponents rejected ${componentCount} component(s) (see components-sync-client log for the reason); retrying in place before dead-lettering`
  );
  return ComponentSendFailureOutcome.RetryInPlace;
}

export type ComponentDeadLetterRecoveryDeps = {
  tracker: ComponentSyncDeadLetterTracker;

  batchLimit: number;

  loadComponentRows: (ids: string[]) => Promise<SyncedComponent[]>;

  sendComponents: (
    components: SyncedComponent[]
  ) => Promise<ComponentSyncSendResult>;
  diag: TransitionLogger;

  logTag: string;

  isCurrent?: () => boolean;
};

export async function recoverComponentDeadLetters(
  deps: ComponentDeadLetterRecoveryDeps
): Promise<boolean> {
  const {
    tracker,
    batchLimit,
    loadComponentRows,
    sendComponents,
    diag,
    logTag,
    isCurrent,
  } = deps;
  const nowMs = Date.now();
  const dueIds = tracker.takeDueDeadLetters(nowMs, batchLimit);
  if (dueIds.length === 0) {
    return false;
  }
  let components: SyncedComponent[];
  try {
    components = await loadComponentRows(dueIds);
  } catch (error) {
    diag.note(
      "warn",
      "dead-letter-load-failed",
      `loading ${dueIds.length} dead-lettered component row(s) failed: ${errorMessage(error)}`
    );
    return true;
  }
  if (components.length === 0) {
    diag.note(
      "warn",
      "dead-letter-load-empty",
      `dead-letter re-attempt loaded 0 rows for ${dueIds.length} due id(s); leaving them queued (DB may be temporarily unavailable — never dropped)`
    );
    return true;
  }

  if (isCurrent && !isCurrent()) {
    return true;
  }
  let sendResult: ComponentSyncSendResult;
  try {
    sendResult = await sendComponents(components);
  } catch (error) {
    diag.note(
      "warn",
      "dead-letter-send-threw",
      `dead-letter re-attempt threw for ${components.length} component(s): ${errorMessage(error)}; lane-wide, not counting against the row's retry budget`
    );
    return true;
  }

  if (isCurrent && !isCurrent()) {
    return true;
  }
  if (sendResult.outcome === ComponentSyncSendOutcome.Accepted) {
    tracker.noteReattemptResult(dueIds, true, nowMs);
    diag.set("ok");
    gatewayLog.info(
      logTag,
      `re-synced ${components.length} dead-lettered agent component(s) to cloud inventory`
    );
    return true;
  }
  if (sendResult.outcome === ComponentSyncSendOutcome.LaneFailure) {
    diag.note(
      "warn",
      "dead-letter-reattempt-lane-failure",
      `dead-letter re-attempt hit a lane-wide failure for ${components.length} component(s) (see components-sync-client log); not counting against the row's retry budget`
    );
    return true;
  }

  tracker.noteReattemptResult(dueIds, false, nowMs);
  diag.note(
    "warn",
    "dead-letter-reattempt-failed",
    `dead-letter re-attempt permanently rejected ${components.length} component(s); backing off (bounded — quarantined after the attempt cap)`
  );
  return true;
}

export function advanceComponentCursor(
  current: ComponentSyncCursorPosition,
  lastRow: ComponentCursorRowLike,
  sourceKey: string,
  persist: AdvanceCursorPersist | undefined,
  deadLetters: readonly ComponentDeadLetterRecord[],
  onPersistOutcome?: ComponentCursorPersistObserver
): ComponentSyncCursorPosition {
  const watermark = lastRow.cursor_key ?? lastRow.last_seen_at ?? "";
  const lastId = lastRow.id;
  const advanced = watermark !== current.watermark || lastId !== current.lastId;
  if (advanced) {
    persistComponentCursorPosition(
      persist,
      sourceKey,

      { watermark, lastId, deadLetters },
      onPersistOutcome
    );
  } else {
    reportPersistOutcome(
      onPersistOutcome,
      ComponentCursorPersistOutcome.Unchanged
    );
  }
  return { watermark, lastId };
}

export function persistComponentCursorPosition(
  persist: AdvanceCursorPersist | undefined,
  sourceKey: string,
  position: ComponentCursorPersistPosition,
  onPersistOutcome?: ComponentCursorPersistObserver
): void {
  if (!persist) {
    reportPersistOutcome(
      onPersistOutcome,
      ComponentCursorPersistOutcome.Unavailable
    );
    return;
  }
  const deadLetters = [...position.deadLetters];
  Promise.resolve(
    persist(sourceKey, {
      observedTopUpdatedAt: position.watermark,
      observedIdsAtTopUpdatedAt: [position.lastId],

      deadLetteredIds: deadLetters.map((record) => record.id),
      deadLetterAttempts: deadLetters,
    })
  )
    .then(
      () =>
        reportPersistOutcome(
          onPersistOutcome,
          ComponentCursorPersistOutcome.Persisted
        ),
      (error: unknown) =>
        reportPersistOutcome(
          onPersistOutcome,
          ComponentCursorPersistOutcome.Failed,
          error
        )
    )
    .catch(() => undefined);
}

function resumedRetryAfterMs(
  nowMs: number,
  attempts: number,
  retryAfterEpochMs: number | undefined
): number {
  const window = attempts > 0 ? componentDeadLetterRetryDelayMs(attempts) : 0;
  if (retryAfterEpochMs === undefined) {
    return nowMs + window;
  }
  return Math.min(Math.max(retryAfterEpochMs, nowMs), nowMs + window);
}

function reportPersistOutcome(
  observer: ComponentCursorPersistObserver | undefined,
  outcome: ComponentCursorPersistOutcome,
  error?: unknown
): void {
  try {
    observer?.(outcome, error);
  } catch {}
}
