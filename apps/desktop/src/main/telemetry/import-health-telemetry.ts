import {
  ImportGroupLabel,
  ImportHealthEvent,
  ImportIngestFailure,
  ImportOutcome,
  type ImportParseDegradedSite,
} from "@closedloop-ai/telemetry-contract/app";
import { TelemetryHarnessName } from "@closedloop-ai/telemetry-contract/resource";
import type { QuarantinedStageCounts } from "../../shared/ingest-quarantine-contract.js";
import {
  parseDegradedSite,
  sessionIngestFailures,
} from "../collectors/engine/collector-ingest-failure.js";
import type { IngestHarnessProgressReport } from "../collectors/engine/collector-manager-ingest-progress.js";
import type { NormalizedSession } from "../collectors/types.js";
import {
  type Importer,
  type ImportResult,
  isDurableImportProgress,
} from "../dashboard/agent-dashboard-db-types.js";
import {
  type WriteDispatchProbe,
  WriteDispatchState,
  WriteQueueCancelOutcome,
} from "../database/write-queue.js";
import type {
  DesktopImportHealthEventInput,
  MaterializeImportHealthEvent,
} from "./app-otel-runtime-import-health.js";
import { raceShutdownDeadline } from "./shutdown-deadline.js";

const IMPORT_HEALTH_TICK_MS = 5 * 60_000;

const IMPORT_PENDING_SNAPSHOT_LIMIT = 1000;

const KNOWN_IMPORT_GROUP_LABELS: ReadonlySet<string> = new Set(
  Object.values(ImportGroupLabel)
);

const KNOWN_TELEMETRY_HARNESS_NAMES: ReadonlySet<string> = new Set(
  Object.values(TelemetryHarnessName)
);

const SESSION_QUALITY_DEDUPE_LIMIT = 1000;

export type ImportHealthTrackerOptions = {
  emitImportHealth: (input: DesktopImportHealthEventInput) => void;
  listPendingRevisionSessionIds: (limit: number) => Promise<string[]>;
  reportHarnessProgress?: () => IngestHarnessProgressReport[];
  readQuarantinedCounts?: () => QuarantinedStageCounts;
  log?: (message: string) => void;
  tickMs?: number;
};

export type ImportHealthTracker = {
  wrapImporter(importer: Importer): Importer;
  noteIngestFailure(reason: ImportIngestFailure): void;
  noteWatchLost(harness: string): void;
  noteMaterializeOutcome(
    harness: TelemetryHarnessName,
    kind: MaterializeImportHealthEvent
  ): void;
  flushNow(): Promise<void>;
  dispose(): void;
};

export function createImportHealthTracker(
  options: ImportHealthTrackerOptions
): ImportHealthTracker {
  const tickMs = options.tickMs ?? IMPORT_HEALTH_TICK_MS;

  let disposed = false;
  let sessionsIncomplete = 0;
  let importsProgressed = 0;
  let importsUnlanded = 0;
  let importsInFlight = 0;
  const failedGroupCounts = new Map<ImportGroupLabel, number>();
  const ingestFailureCounts = new Map<string, IngestFailureTally>();
  const qualityCountedReasons = new Set<string>();
  let previousPendingIds: ReadonlySet<string> | null = null;
  let tickTimer: ReturnType<typeof setInterval> | null = null;

  const logFailure = (what: string, error: unknown): void => {
    options.log?.(
      `import-health ${what} failed: ${error instanceof Error ? error.message : String(error)}`
    );
  };

  const samplePendingSentinel = async (): Promise<{
    survivors: number;
    unprovenBacklog: boolean;
  }> => {
    const current = new Set(
      await options.listPendingRevisionSessionIds(IMPORT_PENDING_SNAPSHOT_LIMIT)
    );
    const previous = previousPendingIds;
    previousPendingIds = current;
    if (previous === null) {
      return { survivors: 0, unprovenBacklog: current.size > 0 };
    }
    let survivors = 0;
    for (const id of current) {
      if (previous.has(id)) {
        survivors++;
      }
    }
    return { survivors, unprovenBacklog: false };
  };

  const emitUncomputedWindow = (incomplete: number): void => {
    if (disposed) {
      return;
    }
    try {
      options.emitImportHealth({
        kind: ImportHealthEvent.Pass,
        outcome: ImportOutcome.Error,
        sessionsIncomplete: incomplete,
      });
    } catch (error) {
      logFailure("uncomputed-window emit", error);
    }
  };

  const emitOne = (
    input: DesktopImportHealthEventInput,
    label = "harness progress emit"
  ): void => {
    try {
      options.emitImportHealth(input);
    } catch (error) {
      logFailure(label, error);
    }
  };

  const emitHarnessProgress = (): void => {
    if (disposed) {
      return;
    }
    let report: IngestHarnessProgressReport[];
    try {
      report = options.reportHarnessProgress?.() ?? [];
    } catch (error) {
      logFailure("harness progress report", error);
      return;
    }
    for (const harness of report) {
      if (!isTelemetryHarnessName(harness.harness)) {
        options.log?.(
          `import-health harness report: unknown harness key ${harness.harness}`
        );
        continue;
      }
      if (harness.notAdvancing) {
        emitOne({
          kind: ImportHealthEvent.HarnessNotAdvancing,
          harness: harness.harness,
          ...(harness.remaining === undefined
            ? {}
            : { sourcesRemaining: harness.remaining }),
        });
      }
      if (harness.remaining !== undefined) {
        emitOne({
          kind: ImportHealthEvent.SourcesRemaining,
          harness: harness.harness,
          sourcesRemaining: harness.remaining,
        });
      }
    }
  };

  const tick = async (): Promise<void> => {
    const incomplete = sessionsIncomplete;
    const progressed = importsProgressed;
    const unlanded = importsUnlanded;
    const groupCounts = [...failedGroupCounts.entries()];
    const ingestFailures = [...ingestFailureCounts.values()];
    sessionsIncomplete = 0;
    importsProgressed = 0;
    importsUnlanded = 0;
    failedGroupCounts.clear();
    emitHarnessProgress();
    ingestFailureCounts.clear();
    qualityCountedReasons.clear();
    for (const tally of ingestFailures) {
      try {
        options.emitImportHealth({
          kind: ImportHealthEvent.IngestFailed,
          reason: tally.reason,
          count: tally.count,
          ...(tally.degradedSite === undefined
            ? {}
            : { degradedSite: tally.degradedSite }),
        });
      } catch (error) {
        logFailure("ingest-failure emit", error);
      }
    }
    let sentinel: { survivors: number; unprovenBacklog: boolean };
    let quarantined: QuarantinedStageCounts | undefined;
    try {
      for (const [groupLabel, count] of groupCounts) {
        options.emitImportHealth({
          kind: ImportHealthEvent.GroupFailed,
          groupLabel,
          count,
        });
      }
      sentinel = await samplePendingSentinel();
      quarantined = options.readQuarantinedCounts?.();
    } catch (error) {
      logFailure("tick", error);
      emitUncomputedWindow(incomplete);
      return;
    }
    if (disposed) {
      return;
    }
    try {
      options.emitImportHealth({
        kind: ImportHealthEvent.Pass,
        outcome: resolveImportOutcome({
          inFlight: importsInFlight,
          progressed,
          unlanded,
          survivors: sentinel.survivors,
          unprovenBacklog: sentinel.unprovenBacklog,
        }),
        sessionsIncomplete: incomplete,
        sessionsPendingRevision: sentinel.survivors,
        ...(quarantined ? { quarantinedByStage: quarantined } : {}),
      });
    } catch (error) {
      logFailure("pass emit", error);
      emitUncomputedWindow(incomplete);
    }
  };

  const startTicking = (): void => {
    if (disposed || tickTimer) {
      return;
    }
    tickTimer = setInterval(() => {
      tick().catch((error: unknown) => logFailure("scheduled tick", error));
    }, tickMs);
    tickTimer.unref?.();
  };

  const noteIngestFailure = (
    reason: ImportIngestFailure,
    degradedSite?: ImportParseDegradedSite
  ): void => {
    if (disposed) {
      return;
    }
    const key = ingestFailureKey(reason, degradedSite);
    const tally = ingestFailureCounts.get(key);
    if (tally) {
      tally.count += 1;
      return;
    }
    ingestFailureCounts.set(key, { reason, degradedSite, count: 1 });
  };

  const noteWatchLost = (harness: string): void => {
    if (disposed) {
      return;
    }
    if (!isTelemetryHarnessName(harness)) {
      options.log?.(`import-health watch lost: unknown harness key ${harness}`);
      return;
    }
    emitOne({ kind: ImportHealthEvent.WatchLost, harness }, "watch lost emit");
  };

  const noteMaterializeOutcome = (
    harness: TelemetryHarnessName,
    kind: MaterializeImportHealthEvent
  ): void => {
    if (disposed) {
      return;
    }
    emitOne({ kind, harness }, "materialize outcome emit");
  };

  const observeSessionQuality = (session: NormalizedSession): void => {
    const reasons = sessionIngestFailures(session);
    if (reasons.length === 0) {
      return;
    }
    const site = parseDegradedSite(session.parseQuality);
    for (const reason of reasons) {
      const key = sessionReasonKey(session.sessionId, reason);
      if (qualityCountedReasons.has(key)) {
        continue;
      }
      if (qualityCountedReasons.size < SESSION_QUALITY_DEDUPE_LIMIT) {
        qualityCountedReasons.add(key);
      }
      noteIngestFailure(
        reason,
        PARSE_QUALITY_ATTRIBUTED_REASONS.has(reason) ? site : undefined
      );
    }
  };

  const observe = (result: ImportResult): void => {
    if (disposed) {
      return;
    }
    if (isDurableImportProgress(result)) {
      importsProgressed++;
    } else if (result.unchanged !== true) {
      importsUnlanded++;
    }
    if (result.incomplete) {
      sessionsIncomplete++;
    }
    for (const label of result.failedGroups ?? []) {
      const mapped = KNOWN_IMPORT_GROUP_LABELS.has(label)
        ? (label as ImportGroupLabel)
        : ImportGroupLabel.Unknown;
      failedGroupCounts.set(mapped, (failedGroupCounts.get(mapped) ?? 0) + 1);
    }
  };

  startTicking();

  return {
    wrapImporter(importer: Importer): Importer {
      const forwardCancel = importer.cancelInFlightWrite
        ? (sessionId: string, reason?: Error) =>
            importer.cancelInFlightWrite?.(sessionId, reason) ??
            WriteQueueCancelOutcome.None
        : undefined;
      const forwardHasUndispatchedWrite = importer.hasUndispatchedWrite
        ? (sessionId: string) =>
            importer.hasUndispatchedWrite?.(sessionId) ?? ABSENT_WRITE_PROBE
        : undefined;
      return {
        importSession: async (session, harness, parsePolicy) => {
          importsInFlight++;
          try {
            try {
              observeSessionQuality(session);
            } catch (error) {
              logFailure("observe session quality", error);
            }
            const result = await importer.importSession(
              session,
              harness,
              parsePolicy
            );
            try {
              observe(result);
            } catch (error) {
              logFailure("observe", error);
            }
            return result;
          } catch (error) {
            if (!disposed) {
              importsUnlanded++;
            }
            throw error;
          } finally {
            importsInFlight--;
          }
        },
        ...(forwardCancel ? { cancelInFlightWrite: forwardCancel } : {}),
        ...(forwardHasUndispatchedWrite
          ? { hasUndispatchedWrite: forwardHasUndispatchedWrite }
          : {}),
      };
    },
    noteIngestFailure,
    noteWatchLost,
    noteMaterializeOutcome,
    flushNow(): Promise<void> {
      return tick();
    },
    dispose(): void {
      disposed = true;
      if (tickTimer) {
        clearInterval(tickTimer);
        tickTimer = null;
      }
      sessionsIncomplete = 0;
      importsProgressed = 0;
      importsUnlanded = 0;
      failedGroupCounts.clear();
      ingestFailureCounts.clear();
      qualityCountedReasons.clear();
      previousPendingIds = null;
    },
  };
}

export type ImportHealthDatabase = {
  importer: Importer;
  listImportPendingSessionIds: (limit: number) => Promise<string[]>;
};

export type InstallImportHealthTrackingOptions = {
  emitImportHealth?: (input: DesktopImportHealthEventInput) => void;
  database: ImportHealthDatabase;
  reportHarnessProgress?: () => IngestHarnessProgressReport[];
  readQuarantinedCounts?: () => QuarantinedStageCounts;
  log: (message: string) => void;
};

export type InstalledImportHealthTracking = {
  importer: Importer;
  noteIngestFailure: (reason: ImportIngestFailure) => void;
  noteWatchLost: (harness: string) => void;
  noteMaterializeOutcome: (
    harness: TelemetryHarnessName,
    kind: MaterializeImportHealthEvent
  ) => void;
  shutdown: () => Promise<void>;
};

export function installImportHealthTracking(
  options: InstallImportHealthTrackingOptions
): InstalledImportHealthTracking {
  const emitImportHealth = options.emitImportHealth;
  if (!emitImportHealth) {
    return {
      importer: options.database.importer,
      noteIngestFailure: () => undefined,
      noteWatchLost: () => undefined,
      noteMaterializeOutcome: () => undefined,
      shutdown: () => Promise.resolve(),
    };
  }
  const tracker = createImportHealthTracker({
    emitImportHealth,
    listPendingRevisionSessionIds: (limit) =>
      options.database.listImportPendingSessionIds(limit),
    ...(options.reportHarnessProgress
      ? { reportHarnessProgress: options.reportHarnessProgress }
      : {}),
    ...(options.readQuarantinedCounts
      ? { readQuarantinedCounts: options.readQuarantinedCounts }
      : {}),
    log: options.log,
  });
  return {
    importer: tracker.wrapImporter(options.database.importer),
    noteIngestFailure: (reason) => tracker.noteIngestFailure(reason),
    noteWatchLost: (harness) => tracker.noteWatchLost(harness),
    noteMaterializeOutcome: (harness, kind) =>
      tracker.noteMaterializeOutcome(harness, kind),
    shutdown: async () => {
      await raceShutdownDeadline(tracker.flushNow());
      tracker.dispose();
    },
  };
}

function resolveImportOutcome(tallyWindow: {
  inFlight: number;
  progressed: number;
  unlanded: number;
  survivors: number;
  unprovenBacklog: boolean;
}): ImportOutcome {
  if (tallyWindow.progressed > 0) {
    return ImportOutcome.Imported;
  }
  if (
    tallyWindow.unlanded > 0 ||
    tallyWindow.inFlight > 0 ||
    tallyWindow.survivors > 0 ||
    tallyWindow.unprovenBacklog
  ) {
    return ImportOutcome.Wedged;
  }
  return ImportOutcome.Empty;
}

function isTelemetryHarnessName(key: string): key is TelemetryHarnessName {
  return KNOWN_TELEMETRY_HARNESS_NAMES.has(key);
}

function sessionReasonKey(
  sessionId: string,
  reason: ImportIngestFailure
): string {
  return `${reason}\u0000${sessionId}`;
}

const ABSENT_WRITE_PROBE: WriteDispatchProbe = {
  state: WriteDispatchState.Absent,
  taskSeq: null,
};

type IngestFailureTally = {
  reason: ImportIngestFailure;
  degradedSite: ImportParseDegradedSite | undefined;
  count: number;
};

const PARSE_QUALITY_SITE_APPLIES: Record<ImportIngestFailure, boolean> = {
  [ImportIngestFailure.SourceParseThrew]: false,
  [ImportIngestFailure.SourceParseTimedOut]: false,
  [ImportIngestFailure.SessionParseDegraded]: true,
  [ImportIngestFailure.SessionParseUnreadable]: true,
  [ImportIngestFailure.SessionRecordsUnrouted]: false,
  [ImportIngestFailure.SessionPayloadClamped]: false,
};

const PARSE_QUALITY_ATTRIBUTED_REASONS: ReadonlySet<ImportIngestFailure> =
  new Set(
    Object.entries(PARSE_QUALITY_SITE_APPLIES)
      .filter(([, applies]) => applies)
      .map(([reason]) => reason as ImportIngestFailure)
  );

function ingestFailureKey(
  reason: ImportIngestFailure,
  degradedSite: ImportParseDegradedSite | undefined
): string {
  return `${reason}\u0000${degradedSite ?? ""}`;
}
