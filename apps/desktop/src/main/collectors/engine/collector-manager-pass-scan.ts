import type { OwnerStampedSession } from "../../database/session-owner-identity.js";
import {
  type AccountSourceHold,
  isAccountSourceHeld,
} from "../../session/account-source-hold.js";
import type { HarnessCollector, NormalizedSession } from "../types.js";
import type { CatchupCache } from "./catchup-cache.js";
import type { IngestProgressTracker } from "./collector-manager-ingest-progress.js";
import {
  collectPendingSources,
  measurePendingSourceBytes,
  type PendingSource,
  type WatcherEventSources,
} from "./collector-pending-sources.js";
import type { E2eAbandonHistoricalPass } from "./e2e-boot-import-abandon-seam.js";
import type { ParseQuarantine } from "./parse-quarantine.js";

type ImportPassScanDeps = {
  collector: HarnessCollector;
  cache: CatchupCache | undefined;
  quarantine: ParseQuarantine | undefined;
  generation: number;
  lowDutyImport: boolean;
  ingest: IngestProgressTracker;
  resolveSources: () => WatcherEventSources;
  loadExistingSessionIds: () => Promise<ReadonlySet<string> | undefined>;
  waitForRendererBackgroundSlot: () => Promise<void>;
  isImportActive: (generation: number) => boolean;
  deleteSessionRow?: (sessionId: string) => Promise<boolean>;
  log: (message: string) => void;
  e2eAbandonHistoricalPass?: E2eAbandonHistoricalPass;
  accountHold?: AccountSourceHold;
  listExistingSessionIds?: () => Promise<ReadonlySet<string>>;
};

type ImportPassScan = {
  active: boolean;
  sources: string[];
  changedPathsBySource: ReadonlyMap<string, string[]>;
  pendingSources: Awaited<ReturnType<typeof collectPendingSources>>;
  pendingBytesBySource: ReadonlyMap<string, number>;
  existingSessionIds: ReadonlySet<string> | undefined;
  trackProgress: boolean;
  takeUnheld: (
    pending: PendingSource,
    sessions: NormalizedSession[]
  ) => Promise<TakenSessions>;
};

type TakenSessions = {
  sessions: NormalizedSession[];
  anyHeld: boolean;
  settleHold: (keptLanded: boolean) => boolean;
};

const keepAll = (sessions: NormalizedSession[]): TakenSessions => ({
  sessions,
  anyHeld: false,
  settleHold: (keptLanded) => keptLanded,
});

function abandonedScan(trackProgress: boolean): ImportPassScan {
  return {
    active: false,
    sources: [],
    changedPathsBySource: new Map(),
    pendingSources: [],
    pendingBytesBySource: new Map(),
    existingSessionIds: undefined,
    trackProgress,
    takeUnheld: (_pending, sessions) => Promise.resolve(keepAll(sessions)),
  };
}

async function deleteFoldedChildren({
  collector,
  foldedChildSessionIds,
  generation,
  isImportActive,
  deleteSessionRow,
  log,
}: {
  collector: HarnessCollector;
  foldedChildSessionIds: ReadonlySet<string>;
  generation: number;
  isImportActive: (generation: number) => boolean;
  deleteSessionRow?: (sessionId: string) => Promise<boolean>;
  log: (message: string) => void;
}): Promise<void> {
  if (!deleteSessionRow) {
    return;
  }
  for (const sessionId of foldedChildSessionIds) {
    if (!isImportActive(generation)) {
      break;
    }
    try {
      await deleteSessionRow(sessionId);
    } catch (error) {
      log(
        `collector ${collector.key} folded-child cleanup failed for ${sessionId}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
}

export async function scanImportPass(
  deps: ImportPassScanDeps
): Promise<ImportPassScan> {
  const {
    collector,
    cache,
    quarantine,
    generation,
    lowDutyImport,
    ingest,
    resolveSources,
    loadExistingSessionIds,
    waitForRendererBackgroundSlot,
    isImportActive,
    deleteSessionRow,
    log,
    e2eAbandonHistoricalPass,
    accountHold,
    listExistingSessionIds,
  } = deps;
  if (lowDutyImport && !ingest.hasEntry(collector.key)) {
    ingest.markPreparing(collector.key);
    await waitForRendererBackgroundSlot();
    if (!isImportActive(generation)) {
      ingest.clearPreparing(collector.key);
      return abandonedScan(false);
    }
  }
  const trackProgress =
    lowDutyImport && ingest.isFirstPassPending(collector.key);
  try {
    const { sources, changedPathsBySource } = resolveSources();
    const existingSessionIds = await loadExistingSessionIds();
    const foldedChildSessionIds = new Set<string>();
    const collectedSources = await collectPendingSources(
      collector,
      cache,
      sources,
      existingSessionIds,
      foldedChildSessionIds,
      quarantine
    );
    const pendingSources = accountHold
      ? collectedSources.filter(
          (pending) => !isPendingSourceHeld(pending, collector, accountHold)
        )
      : collectedSources;
    if (!isImportActive(generation)) {
      return abandonedScan(trackProgress);
    }
    await deleteFoldedChildren({
      collector,
      foldedChildSessionIds,
      generation,
      isImportActive,
      deleteSessionRow,
      log,
    });
    if (!isImportActive(generation)) {
      return abandonedScan(trackProgress);
    }
    let pendingBytesBySource: ReadonlyMap<string, number> = new Map();
    if (trackProgress && pendingSources.length > 0) {
      const measured = await measurePendingSourceBytes(pendingSources);
      if (!isImportActive(generation)) {
        return abandonedScan(trackProgress);
      }
      pendingBytesBySource = measured.bytesBySource;
      ingest.beginPass(
        collector.key,
        pendingSources.length,
        measured.totalBytes
      );
      e2eAbandonHistoricalPass?.(collector.key);
    }
    const listExistingForHold = existingForHold(
      existingSessionIds,
      listExistingSessionIds
    );
    return {
      active: true,
      sources,
      changedPathsBySource,
      pendingSources,
      pendingBytesBySource,
      existingSessionIds,
      trackProgress,
      takeUnheld: (pending, parsedSessions) =>
        takeUnheldSessions({
          pending,
          sessions: parsedSessions,
          batchSource: collector.batch === true,
          listExistingSessionIds: listExistingForHold,
          accountHold,
        }),
    };
  } finally {
    ingest.clearPreparing(collector.key);
  }
}

function isPendingSourceHeld(
  pending: PendingSource,
  collector: HarnessCollector,
  hold: AccountSourceHold
): boolean {
  const fingerprint = pendingFingerprint(pending);
  if (fingerprint !== null && hold.isParsedHold(pending.source, fingerprint)) {
    return true;
  }
  return (
    !collector.batch &&
    isAccountSourceHeld(hold, {
      lastWrittenAtMs: pending.stat?.mtimeMs ?? null,
      startedAtMs: null,
    })
  );
}

function pendingFingerprint(pending: PendingSource): string | null {
  const { snapshot, stat } = pending;
  if (snapshot?.fingerprint) {
    return snapshot.fingerprint;
  }
  return stat ? `${stat.mtimeMs}:${stat.size}` : null;
}

async function takeUnheldSessions(input: {
  pending: PendingSource;
  sessions: NormalizedSession[];
  batchSource: boolean;
  listExistingSessionIds?: () => Promise<ReadonlySet<string>>;
  accountHold?: AccountSourceHold;
}): Promise<TakenSessions> {
  const { pending, batchSource, accountHold } = input;
  if (!accountHold) {
    return keepAll(input.sessions);
  }
  const owner = accountHold.ownerForImport();
  const mtimeMs = pending.stat?.mtimeMs ?? null;
  const lastWrittenAtMs = (session: NormalizedSession) =>
    batchSource ? lastSessionInstantMs(session) : mtimeMs;
  const held = input.sessions.filter((session) =>
    isAccountSourceHeld(accountHold, {
      lastWrittenAtMs: lastWrittenAtMs(session),
      startedAtMs: instantMs(session.startedAt),
    })
  );
  const startedElsewhere = held.filter(
    (session) => !accountHold.isHeld(lastWrittenAtMs(session))
  );
  const existing =
    startedElsewhere.length > 0
      ? await input.listExistingSessionIds?.()
      : undefined;
  const kept = input.sessions
    .filter(
      (session) =>
        !held.includes(session) ||
        (startedElsewhere.includes(session) &&
          existing?.has(session.sessionId) === true)
    )
    .map((session): NormalizedSession & OwnerStampedSession =>
      owner ? { ...session, importOwner: owner } : session
    );
  if (kept.length === input.sessions.length) {
    return keepAll(kept);
  }
  const fingerprint = pendingFingerprint(pending);
  return {
    sessions: kept,
    anyHeld: true,
    settleHold: (keptLanded) => {
      if (keptLanded && fingerprint !== null) {
        accountHold.noteParsedHold(pending.source, fingerprint);
      }
      return false;
    },
  };
}

function lastSessionInstantMs(session: NormalizedSession): number | null {
  return instantMs(session.endedAt ?? session.startedAt);
}

function instantMs(instant: string | null | undefined): number | null {
  const parsed = instant ? Date.parse(instant) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

function readOncePerPass(
  read: () => Promise<ReadonlySet<string>>
): () => Promise<ReadonlySet<string>> {
  let pending: Promise<ReadonlySet<string>> | null = null;
  return () => {
    pending ??= read().catch((error: unknown) => {
      pending = null;
      throw error;
    });
    return pending;
  };
}

function existingForHold(
  loaded: ReadonlySet<string> | undefined,
  read: (() => Promise<ReadonlySet<string>>) | undefined
): (() => Promise<ReadonlySet<string>>) | undefined {
  if (loaded !== undefined) {
    return () => Promise.resolve(loaded);
  }
  return read ? readOncePerPass(read) : undefined;
}
