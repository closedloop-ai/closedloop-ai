import { CollectorManager } from "../../src/main/collectors/engine/collector-manager.js";
import type { AttachedDirectoryWatcher } from "../../src/main/collectors/engine/watcher.js";
import type {
  HarnessCollector,
  NormalizedSession,
} from "../../src/main/collectors/types.js";
import type { MemoryIngestStoreProvider } from "../ingest-store-test-utils.js";
import { makeSession as baseSession } from "../normalized-session-test-utils.js";
import { waitForCondition } from "../wait-for-condition.js";

export function makeSession(
  sessionId: string,
  cwd = "/sandbox/project"
): NormalizedSession {
  return baseSession({
    sessionId,
    cwd,
    model: "gpt-5",
    startedAt: "2026-06-07T12:00:00.000Z",
    endedAt: "2026-06-07T12:05:00.000Z",
    userMessages: 1,
    assistantMessages: 1,
    entrypoint: "codex",
  });
}

export function waitUntil(predicate: () => boolean): Promise<void> {
  return waitForCondition(
    predicate,
    2000,
    10,
    "timed out waiting for collector import"
  );
}

export type RecordingDirectoryWatcher = AttachedDirectoryWatcher & {
  closeCount(): number;
  emitError(error: Error): void;
};

export function recordingFsWatcher(): RecordingDirectoryWatcher {
  let closes = 0;
  let onError: ((error: Error) => void) | undefined;
  const watcher: RecordingDirectoryWatcher = {
    on: (_event, listener) => {
      onError = listener;
      return watcher;
    },
    close: () => {
      closes += 1;
    },
    closeCount: () => closes,
    emitError: (error) => onError?.(error),
  };
  return watcher;
}

export function fakeFsWatcher(): AttachedDirectoryWatcher {
  return recordingFsWatcher();
}

export async function noopCooperativeDelay(): Promise<void> {}

export function makeOrphanManager(opts: {
  stateDir: string;
  ingestStores: MemoryIngestStoreProvider;
  source: string;
  sessionId: string;
  imported: string[];
  listExistingSessionIds?: () => Promise<ReadonlySet<string>>;
  onBootImportComplete?: () => void;
}): CollectorManager {
  const collector: HarnessCollector = {
    key: "codex",
    cacheName: "codex",
    allowUnscopedSourceAdmission: true,
    watchRoots: () => [],
    watchMatch: () => true,
    listSources: () => [opts.source],
    parse: () => Promise.resolve([makeSession(opts.sessionId)]),
    sessionIdForSource: (s: string) =>
      s === opts.source ? opts.sessionId : null,
  };
  return new CollectorManager({
    importer: {
      importSession: (session) => {
        opts.imported.push(session.sessionId);
        return Promise.resolve({ skipped: false, reactivated: false });
      },
    },
    stateDir: opts.stateDir,
    ingestStores: opts.ingestStores.provider,
    emit: () => {},
    getCollectionMode: () => "disabled",
    catchupPollMs: null,
    collectors: [collector],
    listExistingSessionIds: opts.listExistingSessionIds,
    onBootImportComplete: opts.onBootImportComplete,
  });
}

export async function runBootImport(
  stateDir: string,
  collector: HarnessCollector,
  ingestStores: MemoryIngestStoreProvider
): Promise<void> {
  let resolveBootComplete: (() => void) | undefined;
  const bootComplete = new Promise<void>((resolve) => {
    resolveBootComplete = resolve;
  });
  const manager = new CollectorManager({
    importer: {
      importSession: () =>
        Promise.resolve({ skipped: false, reactivated: false }),
    },
    stateDir,
    ingestStores: ingestStores.provider,
    emit: () => {},
    getCollectionMode: () => "disabled",
    catchupPollMs: null,
    onBootImportComplete: () => {
      resolveBootComplete?.();
    },
    collectors: [collector],
  });

  manager.start();
  await bootComplete;
  await manager.stop();
}
