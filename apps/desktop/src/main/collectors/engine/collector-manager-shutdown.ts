import type { CatchupCache } from "./catchup-cache.js";
import type { BatchResumeCursors } from "./collector-manager-batch-resume.js";
import type { IngestProgressTracker } from "./collector-manager-ingest-progress.js";
import type { DeferredImportTask } from "./collector-manager-startup.js";
import type { HistoricalParseRunner } from "./historical-parse-runner.js";
import type { ParseQuarantine } from "./parse-quarantine.js";
import type { HarnessWatcher } from "./watcher.js";

export type CollectorEpochTeardown = {
  clearBootImportWatchdog: () => void;
  resumeImport: () => void;
  ingest: IngestProgressTracker;
  batchResume: BatchResumeCursors;
  deferredImportTasks: Set<DeferredImportTask>;
  watchers: HarnessWatcher[];
  caches: Iterable<CatchupCache>;
  quarantines: Iterable<ParseQuarantine>;
  historicalParseRunner: HistoricalParseRunner | undefined;
};

export async function teardownCollectorEpoch(
  epoch: CollectorEpochTeardown
): Promise<void> {
  epoch.clearBootImportWatchdog();
  epoch.resumeImport();
  epoch.ingest.resetForStop();
  const batchResumeFlushed = epoch.batchResume.flush();
  for (const task of epoch.deferredImportTasks) {
    task.cancel();
  }
  epoch.deferredImportTasks.clear();
  for (const watcher of epoch.watchers) {
    try {
      watcher.stop();
    } catch {}
  }
  epoch.watchers.length = 0;
  for (const cache of epoch.caches) {
    cache.flush();
  }
  for (const quarantine of epoch.quarantines) {
    quarantine.flush();
  }
  epoch.historicalParseRunner?.stop();
  await batchResumeFlushed;
  epoch.batchResume.clear();
}
