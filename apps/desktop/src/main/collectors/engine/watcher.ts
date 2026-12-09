import { existsSync, watch } from "node:fs";

export type AttachedDirectoryWatcher = {
  on(event: "error", listener: (error: Error) => void): unknown;
  close(): void;
};

const DEBOUNCE_MS = 600;
const RETRY_MS = 4000;
const MAX_RETRY_ATTEMPTS = 75;
const MAX_PENDING_EVENTS = 1000;
const CATCHUP_POLL_MS = 60_000;

export type HarnessWatcherEvent = {
  root: string;
  filename: string;
};

export type HarnessImportControls = {
  shouldYieldToLiveEvents: () => boolean;
};

export const HarnessImportOutcome = {
  Completed: "completed",
  Incomplete: "incomplete",
  RetriesExhausted: "retries_exhausted",
} as const;
export type HarnessImportOutcome =
  (typeof HarnessImportOutcome)[keyof typeof HarnessImportOutcome];

export type HarnessImportResult = {
  outcome: HarnessImportOutcome;
};

type WatchListener = (
  eventType: string,
  filename: string | Buffer | null
) => void;

export type HarnessWatcherOptions = {
  roots: () => string[];
  match: (filename: string) => boolean;
  runImport: (
    events: HarnessWatcherEvent[] | null,
    controls?: HarnessImportControls
  ) => Promise<HarnessImportResult | undefined>;
  runInitialImport?: boolean;
  initialImportDelayMs?: number;
  catchupPollMs?: number | null;
  watchDirectory?: (
    root: string,
    listener: WatchListener
  ) => AttachedDirectoryWatcher;
  onWatchLost?: () => void;
  log?: (message: string) => void;
};

export type HarnessWatcher = {
  start(): Promise<void>;
  stop(): void;
};

export function createHarnessWatcher(
  options: HarnessWatcherOptions
): HarnessWatcher {
  let started = false;
  let drainingImports: Promise<void> | null = null;
  let debounceTimer: NodeJS.Timeout | null = null;
  let initialImportTimer: NodeJS.Timeout | null = null;
  let initialImportImmediate: NodeJS.Immediate | null = null;
  let resolveScheduledInitialImport: (() => void) | null = null;
  let retryTimer: NodeJS.Timeout | null = null;
  let retryAttempts = 0;
  let historicalImportEnabled = true;
  let catchupTimer: NodeJS.Timeout | null = null;
  const watchers: AttachedDirectoryWatcher[] = [];
  const attached = new Set<string>();
  const everAttached = new Set<string>();
  const armFailed = new Set<string>();
  const pendingEvents: HarnessWatcherEvent[] = [];
  const pendingEventKeys = new Set<string>();
  let pendingHistoricalImport = false;

  function queueImport(events: HarnessWatcherEvent[] | null): Promise<void> {
    if (events === null) {
      pendingHistoricalImport = true;
    } else {
      for (const event of events) {
        enqueueEvent(event);
      }
    }
    return ensureDrainingImports();
  }

  function ensureDrainingImports(): Promise<void> {
    if (!drainingImports) {
      drainingImports = drainImports().finally(() => {
        drainingImports = null;
      });
    }
    return drainingImports;
  }

  async function drainImports(): Promise<void> {
    for (;;) {
      const importEvents = nextImportEvents();
      if (importEvents === undefined) {
        return;
      }
      try {
        const result = await options.runImport(
          importEvents,
          importEvents === null
            ? { shouldYieldToLiveEvents: hasPendingLiveEvents }
            : undefined
        );
        if (
          importEvents === null &&
          result?.outcome === HarnessImportOutcome.Incomplete
        ) {
          pendingHistoricalImport = true;
        }
      } catch {}
    }
  }

  function scheduleImport(event: HarnessWatcherEvent): void {
    enqueueEvent(event);
    if (debounceTimer) {
      return;
    }
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      void ensureDrainingImports();
    }, DEBOUNCE_MS);
  }

  function attach(root: string): boolean {
    if (attached.has(root)) {
      return true;
    }
    try {
      if (!existsSync(root)) {
        return false;
      }
      const watchDirectory =
        options.watchDirectory ??
        ((watchRoot: string, listener: WatchListener) =>
          watch(watchRoot, { recursive: true }, listener));
      const w = watchDirectory(root, (_event, filename) => {
        if (!filename) {
          return;
        }
        const matchedFilename = String(filename);
        if (!options.match(matchedFilename)) {
          return;
        }
        scheduleImport({ root, filename: matchedFilename });
      });
      w.on("error", (error) => dropFailedWatch(root, w, error));
      watchers.push(w);
      attached.add(root);
      everAttached.add(root);
      armFailed.delete(root);
      options.log?.(`live watch attached to ${root}`);
      return true;
    } catch (error) {
      noteArmFailure(root, error);
      return false;
    }
  }

  function tryAttachAll(): AttachSweepResult {
    const newlyAttached: string[] = [];
    let allAttached = true;
    for (const root of options.roots()) {
      const wasAttached = attached.has(root);
      if (!attach(root)) {
        allAttached = false;
        continue;
      }
      if (!wasAttached) {
        newlyAttached.push(root);
      }
    }
    return { allAttached, newlyAttached };
  }

  function start(): Promise<void> {
    if (started) {
      return Promise.resolve();
    }
    started = true;

    const runInitialImport = options.runInitialImport ?? true;
    historicalImportEnabled = runInitialImport;
    const firstImport = runInitialImport
      ? scheduleInitialImport(
          () => queueImport(null),
          options.initialImportDelayMs
        )
      : Promise.resolve();

    const catchupPollMs =
      options.catchupPollMs === undefined
        ? CATCHUP_POLL_MS
        : options.catchupPollMs;
    if (catchupPollMs != null) {
      catchupTimer = setInterval(() => {
        tryAttachAll();
        void queueImport(null);
      }, catchupPollMs);
      catchupTimer.unref();
    }

    if (!tryAttachAll().allAttached) {
      ensureAttachRetry();
    }

    return firstImport;
  }

  function stop(): void {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (initialImportTimer) {
      clearTimeout(initialImportTimer);
      initialImportTimer = null;
    }
    if (initialImportImmediate) {
      clearImmediate(initialImportImmediate);
      initialImportImmediate = null;
    }
    resolveScheduledInitialImport?.();
    resolveScheduledInitialImport = null;
    pendingHistoricalImport = false;
    pendingEvents.length = 0;
    pendingEventKeys.clear();
    clearAttachRetry();
    retryAttempts = 0;
    if (catchupTimer) {
      clearInterval(catchupTimer);
      catchupTimer = null;
    }
    for (const w of watchers.splice(0, watchers.length)) {
      try {
        w.close();
      } catch {}
    }
    attached.clear();
    everAttached.clear();
    armFailed.clear();
    started = false;
  }

  return { start, stop };

  function nextImportEvents(): HarnessWatcherEvent[] | null | undefined {
    if (pendingEvents.length > 0) {
      return takePendingEvents();
    }
    if (pendingHistoricalImport) {
      pendingHistoricalImport = false;
      return null;
    }
    return undefined;
  }

  function hasPendingLiveEvents(): boolean {
    return pendingEvents.length > 0;
  }

  function enqueueEvent(event: HarnessWatcherEvent): void {
    if (pendingHistoricalImport) {
      return;
    }
    const key = `${event.root}\0${event.filename}`;
    if (pendingEventKeys.has(key)) {
      return;
    }
    if (pendingEvents.length >= MAX_PENDING_EVENTS) {
      pendingEvents.length = 0;
      pendingEventKeys.clear();
      pendingHistoricalImport = true;
      options.log?.(
        `live event queue for ${event.root} exceeded ${MAX_PENDING_EVENTS} pending changes; discarded the batch for a full sweep`
      );
      return;
    }
    pendingEventKeys.add(key);
    pendingEvents.push(event);
  }

  function takePendingEvents(): HarnessWatcherEvent[] {
    const events = pendingEvents.splice(0, pendingEvents.length);
    pendingEventKeys.clear();
    return events;
  }

  function dropFailedWatch(
    root: string,
    failed: AttachedDirectoryWatcher,
    error: Error
  ): void {
    const index = watchers.indexOf(failed);
    if (index === -1) {
      return;
    }
    watchers.splice(index, 1);
    attached.delete(root);
    try {
      failed.close();
    } catch {}
    options.log?.(
      `live watch on ${root} failed (${error.message}); live events are unobserved until it re-attaches`
    );
    ensureAttachRetry();
  }

  function ensureAttachRetry(): void {
    if (retryTimer) {
      return;
    }
    retryAttempts = 0;
    retryTimer = setInterval(() => {
      if (++retryAttempts > MAX_RETRY_ATTEMPTS) {
        clearAttachRetry();
        options.log?.(
          `gave up the fast re-attach loop after ${MAX_RETRY_ATTEMPTS} attempts; live delivery now depends on the catch-up poll re-attaching`
        );
        if (hasLostLiveWatch()) {
          reportWatchLost(options.onWatchLost);
        }
        return;
      }
      const { allAttached, newlyAttached } = tryAttachAll();
      if (newlyAttached.length > 0 && historicalImportEnabled) {
        void queueImport(null);
      }
      if (allAttached) {
        clearAttachRetry();
      }
    }, RETRY_MS);
    retryTimer.unref();
  }

  function clearAttachRetry(): void {
    if (retryTimer) {
      clearInterval(retryTimer);
      retryTimer = null;
    }
  }

  function hasLostLiveWatch(): boolean {
    for (const root of everAttached) {
      if (!attached.has(root)) {
        return true;
      }
    }
    return armFailed.size > 0;
  }

  function noteArmFailure(root: string, error: unknown): void {
    if (armFailed.has(root)) {
      return;
    }
    armFailed.add(root);
    options.log?.(
      `live watch on ${root} could not be armed (${error instanceof Error ? error.message : String(error)}); live events are unobserved until it attaches`
    );
    ensureAttachRetry();
  }

  function scheduleInitialImport(
    run: () => Promise<void>,
    delayMs = 0
  ): Promise<void> {
    return new Promise<void>((resolve) => {
      resolveScheduledInitialImport = resolve;
      const invoke = () => {
        initialImportTimer = null;
        initialImportImmediate = null;
        resolveScheduledInitialImport = null;
        void run().then(resolve, resolve);
      };
      if (delayMs > 0) {
        initialImportTimer = setTimeout(invoke, delayMs);
        initialImportTimer.unref();
        return;
      }
      initialImportImmediate = setImmediate(invoke);
    });
  }
}

type AttachSweepResult = {
  allAttached: boolean;
  newlyAttached: string[];
};

export function harnessImportOutcomeFor(
  completed: boolean
): HarnessImportOutcome {
  return completed
    ? HarnessImportOutcome.Completed
    : HarnessImportOutcome.Incomplete;
}

function reportWatchLost(sink: (() => void) | undefined): void {
  try {
    sink?.();
  } catch {}
}
