import assert from "node:assert/strict";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "vitest";
import { CollectorManager } from "../src/main/collectors/engine/collector-manager.js";
import type { HistoricalParseRunner } from "../src/main/collectors/engine/historical-parse-runner.js";
import type { HistoricalParseResult } from "../src/main/collectors/engine/historical-parse-source.js";
import { createParseQuarantine } from "../src/main/collectors/engine/parse-quarantine.js";
import type {
  Harness,
  NormalizedSession,
} from "../src/main/collectors/types.js";
import type {
  Importer,
  ImportResult,
} from "../src/main/dashboard/agent-dashboard-db-types.js";
import { createWriteQueue } from "../src/main/database/write-queue.js";
import { deferred } from "./deferred.js";
import { createMemoryIngestStoreProvider } from "./ingest-store-test-utils.js";
import { fakeCollector, makeSession } from "./normalized-session-test-utils.js";

const TEST_PARSE_TIMEOUT_MS = 40;
const TEST_IMPORT_TIMEOUT_MS = 40;
const TEST_CASE_TIMEOUT_MS = 15_000;

async function noopCooperativeDelay(): Promise<void> {}

function createSerializedFakeRunner(
  parseBody: (
    collectorKey: Harness,
    source: string
  ) => Promise<NormalizedSession[]>,
  opts: {
    holdUntil?: (source: string) => Promise<void> | undefined;
  } = {}
): HistoricalParseRunner & { dispatchedSources: string[] } {
  const dispatchedSources: string[] = [];
  let tail: Promise<unknown> = Promise.resolve();
  let abortActive: (() => void) | null = null;

  const dispatchParse = (
    collectorKey: Harness,
    source: string,
    onDispatch?: () => void
  ): Promise<HistoricalParseResult> => {
    dispatchedSources.push(source);
    onDispatch?.();
    return new Promise<HistoricalParseResult>((resolve, reject) => {
      let settled = false;
      abortActive = () => {
        if (settled) {
          return;
        }
        settled = true;
        abortActive = null;
        reject(new Error("historical parse worker aborted (test)"));
      };
      parseBody(collectorKey, source).then(
        (sessions) => {
          if (!settled) {
            settled = true;
            abortActive = null;
            resolve({ sessions });
          }
        },
        (error) => {
          if (!settled) {
            settled = true;
            abortActive = null;
            reject(error instanceof Error ? error : new Error(String(error)));
          }
        }
      );
    });
  };

  const joinTail = (
    collectorKey: Harness,
    source: string,
    onDispatch?: () => void
  ): Promise<HistoricalParseResult> => {
    const result = tail.then(
      () => dispatchParse(collectorKey, source, onDispatch),
      () => dispatchParse(collectorKey, source, onDispatch)
    );
    tail = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  };

  return {
    dispatchedSources,
    parseSource(collectorKey, source, onDispatch) {
      const gate = opts.holdUntil?.(source);
      if (!gate) {
        return joinTail(collectorKey, source, onDispatch);
      }
      return gate.then(() => joinTail(collectorKey, source, onDispatch));
    },
    stop() {
      abortActive?.();
    },
    abortInFlightParse() {
      abortActive?.();
    },
  };
}

test("ISS-4572 (R1): a source that waited behind a poison parse does not charge the queue wait to its own bound and records NO spurious quarantine", {
  timeout: TEST_CASE_TIMEOUT_MS,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), "iss-4572-r1-"));
  const ingestStores = createMemoryIngestStoreProvider();
  const poisonSourceA = join(dir, "poison-a.jsonl");
  const poisonSourceB = join(dir, "poison-b.jsonl");
  const healthySource = join(dir, "healthy.jsonl");
  writeFileSync(poisonSourceA, "{}\n");
  writeFileSync(poisonSourceB, "{}\n");
  writeFileSync(healthySource, "{}\n");
  const mtime = new Date(2_000_000);
  utimesSync(poisonSourceA, mtime, mtime);
  utimesSync(poisonSourceB, mtime, mtime);
  utimesSync(healthySource, mtime, mtime);

  const poisonWedged = deferred<NormalizedSession[]>();
  const isPoison = (source: string): boolean =>
    source === poisonSourceA || source === poisonSourceB;
  const poisonBDispatched = deferred();
  const runner = createSerializedFakeRunner(
    (_key, source) => {
      if (source === poisonSourceB) {
        poisonBDispatched.resolve();
      }
      return isPoison(source)
        ? poisonWedged.promise
        : Promise.resolve([makeSession({ sessionId: "healthy-session" })]);
    },
    {
      holdUntil: (source) =>
        source === healthySource ? poisonBDispatched.promise : undefined,
    }
  );

  const importedSessions: string[] = [];
  const healthyImported = deferred();

  try {
    const manager = new CollectorManager({
      importer: {
        importSession: (session) => {
          importedSessions.push(session.sessionId);
          if (session.sessionId === "healthy-session") {
            healthyImported.resolve();
          }
          return { skipped: false, reactivated: false };
        },
      },
      stateDir: dir,
      ingestStores: ingestStores.provider,
      emit: () => {},
      getCollectionMode: () => "watcher",
      cooperativeDelay: noopCooperativeDelay,
      historicalParseRunner: runner,
      historicalParseTimeoutMs: TEST_PARSE_TIMEOUT_MS,
      parseQuarantineMaxAttempts: 1,
      collectors: [
        fakeCollector("claude", {
          sources: [poisonSourceA, poisonSourceB],
          sessionIdForSource: (source) =>
            source === poisonSourceA ? "poison-a" : "poison-b",
          parse: () => poisonWedged.promise,
        }),
        fakeCollector("codex", {
          sources: [healthySource],
          sessionIdForSource: () => "healthy-session",
          parse: () =>
            Promise.resolve([makeSession({ sessionId: "healthy-session" })]),
        }),
      ],
    });

    manager.start();
    await healthyImported.promise;
    await manager.stop();
    poisonWedged.resolve([]);

    assert.ok(
      importedSessions.includes("healthy-session"),
      "the healthy source imported after the poison parse was dead-lettered"
    );

    const healthyQuarantine = createParseQuarantine({
      store: ingestStores.parseQuarantine("codex"),
      maxAttempts: 1,
    });
    assert.equal(
      healthyQuarantine.quarantinedCount(),
      0,
      "the healthy source recorded NO spurious quarantine for its queue wait (deadline is dispatch-scoped)"
    );

    assert.ok(
      runner.dispatchedSources.includes(poisonSourceA) &&
        runner.dispatchedSources.includes(poisonSourceB),
      "both poison sources were dispatched to the shared runner"
    );
    assert.ok(
      runner.dispatchedSources.indexOf(healthySource) >
        runner.dispatchedSources.indexOf(poisonSourceA),
      "the healthy source dispatched only after waiting behind the poison ones"
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ISS-4572 (R2): a wedged db-host write is evicted so a later source's write proceeds (not parked)", {
  timeout: TEST_CASE_TIMEOUT_MS,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), "iss-4572-r2-"));
  const wedgedSource = join(dir, "wedged.jsonl");
  const laterSource = join(dir, "later.jsonl");
  writeFileSync(wedgedSource, "{}\n");
  writeFileSync(laterSource, "{}\n");
  utimesSync(laterSource, new Date(1_000_000), new Date(1_000_000));
  utimesSync(wedgedSource, new Date(2_000_000), new Date(2_000_000));

  const queue = createWriteQueue();
  const wedgedWrite = deferred<void>();
  const laterWriteRan = deferred<void>();

  const importer: Importer = {
    cancelInFlightWrite: (sessionId, reason) => {
      const evicted = queue.cancel(sessionId, reason);
      if (evicted && sessionId === "wedged-session") {
        wedgedWrite.resolve();
      }
      return evicted;
    },
    importSession: (session): Promise<ImportResult> =>
      queue.run(async () => {
        if (session.sessionId === "wedged-session") {
          await wedgedWrite.promise;
          return { skipped: false, reactivated: false };
        }
        laterWriteRan.resolve();
        return { skipped: false, reactivated: false };
      }, session.sessionId),
  };

  try {
    const manager = new CollectorManager({
      importer,
      stateDir: dir,
      emit: () => {},
      getCollectionMode: () => "watcher",
      cooperativeDelay: noopCooperativeDelay,
      historicalImportSessionTimeoutMs: TEST_IMPORT_TIMEOUT_MS,
      collectors: [
        fakeCollector("claude", {
          sources: [wedgedSource, laterSource],
          sessionIdForSource: (source) =>
            source === wedgedSource ? "wedged-session" : "later-session",
          parse: (source) =>
            Promise.resolve([
              makeSession({
                sessionId:
                  source === wedgedSource ? "wedged-session" : "later-session",
              }),
            ]),
        }),
      ],
    });

    manager.start();
    await laterWriteRan.promise;
    await manager.stop();
    wedgedWrite.resolve();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
