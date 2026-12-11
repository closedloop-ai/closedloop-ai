import type { Harness, HarnessCollector } from "../types.js";
import type { CollectionMode } from "./collection-mode.js";
import {
  createHarnessWatcher,
  type HarnessImportControls,
  type HarnessImportResult,
  type HarnessWatcher,
  type HarnessWatcherEvent,
  type HarnessWatcherOptions,
} from "./watcher.js";

export type DeferredImportTask = {
  promise: Promise<void>;
  cancel(): void;
};

export type HarnessStartupPlan = {
  firstImportPromises: Promise<void>[];
  watchers: HarnessWatcher[];
  deferredTasks: DeferredImportTask[];
};

export type HarnessStartupInput = {
  collectors: readonly HarnessCollector[];
  isCollectorEnabled?: ((harness: Harness) => boolean) | undefined;
  getCollectionMode: (harness: Harness) => CollectionMode;
  historicalImportDelayMs?: number | null | undefined;
  historicalImportStaggerMs?: number | undefined;
  catchupPollMs?: number | null | undefined;
  watchDirectory?: HarnessWatcherOptions["watchDirectory"] | undefined;
  onWatchLost?: ((harness: Harness) => void) | undefined;
  runFullImport: (
    collector: HarnessCollector,
    viaWatcher: boolean,
    controls?: HarnessImportControls
  ) => Promise<HarnessImportResult>;
  runWatcherEventImport: (
    collector: HarnessCollector,
    events: HarnessWatcherEvent[]
  ) => Promise<HarnessImportResult>;
  log: (message: string) => void;
};

export function captureDeferredImport(
  run: () => Promise<unknown>,
  delayMs: number
): DeferredImportTask {
  let settled = false;
  let timeout: NodeJS.Timeout | null = null;
  let immediate: NodeJS.Immediate | null = null;
  let resolvePromise: () => void = () => {};
  const promise = new Promise<void>((resolve) => {
    resolvePromise = resolve;
    const invoke = () => {
      timeout = null;
      immediate = null;
      settled = true;
      run().then(
        () => resolve(),
        () => resolve()
      );
    };
    if (delayMs > 0) {
      timeout = setTimeout(invoke, delayMs);
      timeout.unref();
      return;
    }
    immediate = setImmediate(invoke);
  });

  return {
    promise,
    cancel: () => {
      if (settled) {
        return;
      }
      settled = true;
      if (timeout) {
        clearTimeout(timeout);
        timeout = null;
      }
      if (immediate) {
        clearImmediate(immediate);
        immediate = null;
      }
      resolvePromise();
    },
  };
}

export function scheduleHarnessStartup(
  input: HarnessStartupInput
): HarnessStartupPlan {
  const plan: HarnessStartupPlan = {
    firstImportPromises: [],
    watchers: [],
    deferredTasks: [],
  };
  const configuredHistoricalImportDelayMs = input.historicalImportDelayMs;
  const runHistoricalImport = configuredHistoricalImportDelayMs !== null;
  const historicalImportDelayMs = configuredHistoricalImportDelayMs ?? 0;
  const historicalImportStaggerMs = input.historicalImportStaggerMs ?? 0;
  let historicalImportIndex = 0;
  for (const collector of input.collectors) {
    if (input.isCollectorEnabled?.(collector.key) === false) {
      continue;
    }
    const watch = input.getCollectionMode(collector.key) === "watcher";
    const collectorHistoricalDelayMs = runHistoricalImport
      ? historicalImportDelayMs +
        historicalImportIndex++ * historicalImportStaggerMs
      : historicalImportDelayMs;
    if (watch) {
      const watcher = startCollectorWatcher(
        input,
        collector,
        runHistoricalImport,
        collectorHistoricalDelayMs
      );
      const firstImport = watcher.start();
      if (runHistoricalImport) {
        plan.firstImportPromises.push(firstImport);
      }
      plan.watchers.push(watcher);
    } else if (runHistoricalImport) {
      const task = captureDeferredImport(
        () => input.runFullImport(collector, false),
        collectorHistoricalDelayMs
      );
      plan.deferredTasks.push(task);
      plan.firstImportPromises.push(task.promise);
    }
  }
  return plan;
}

function startCollectorWatcher(
  input: HarnessStartupInput,
  collector: HarnessCollector,
  runHistoricalImport: boolean,
  historicalDelayMs: number
): HarnessWatcher {
  return createHarnessWatcher({
    roots: () => collector.watchRoots(),
    match: (filename) => collector.watchMatch(filename),
    runImport: (events, controls) =>
      events === null
        ? input.runFullImport(collector, true, controls)
        : input.runWatcherEventImport(collector, events),
    runInitialImport: runHistoricalImport,
    initialImportDelayMs: historicalDelayMs || undefined,
    catchupPollMs: runHistoricalImport ? input.catchupPollMs : null,
    ...(input.watchDirectory ? { watchDirectory: input.watchDirectory } : {}),
    onWatchLost: () => input.onWatchLost?.(collector.key),
    log: input.log,
  });
}
