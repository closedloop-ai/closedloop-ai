import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "vitest";
import { CollectorManager } from "../src/main/collectors/engine/collector-manager.js";
import type { HarnessCollector } from "../src/main/collectors/types.js";
import { createMemoryIngestStoreProvider } from "./ingest-store-test-utils.js";
import { makeSession } from "./normalized-session-test-utils.js";
import { waitForCondition } from "./wait-for-condition.js";

async function noopCooperativeDelay(): Promise<void> {}

function waitUntil(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  return waitForCondition(predicate, timeoutMs, 1, "waitUntil timed out");
}

test("CollectorManager.stop(): a generation parked in the folded-child delete loop does not repopulate/clobber ingestProgress when it resumes after a restart", async () => {
  const dir = mkdtempSync(join(tmpdir(), "collector-manager-gen-guard-"));
  try {
    const stateDir = join(dir, "state");
    const ingestStores = createMemoryIngestStoreProvider();
    const burstSource = join(dir, "codex-burst.jsonl");
    const newSource = join(dir, "codex-new.jsonl");
    writeFileSync(burstSource, "{}\n");
    const burstSessionId = `session-${burstSource}`;

    let releaseFirstDelete: (() => void) | undefined;
    let deleteCalls = 0;
    const deleteSessionRow = (_sessionId: string): Promise<boolean> => {
      deleteCalls += 1;
      if (deleteCalls === 1) {
        return new Promise<boolean>((resolve) => {
          releaseFirstDelete = () => resolve(true);
        });
      }
      return Promise.resolve(true);
    };

    let listSources = [burstSource];
    const collector: HarnessCollector = {
      key: "codex",
      cacheName: "codex",
      allowUnscopedSourceAdmission: true,
      watchRoots: () => [],
      watchMatch: () => true,
      listSources: () => [...listSources],
      parse: async (source) => [
        makeSession({ sessionId: `session-${source}` }),
      ],
      isBurstArtifactSource: (source: string) => source === burstSource,
      sessionIdForSource: (source: string) => `session-${source}`,
    };

    let resolveBoot: (() => void) | undefined;
    const makeManager = () =>
      new CollectorManager({
        importer: {
          importSession: async () => ({ skipped: false, reactivated: false }),
        },
        stateDir,
        ingestStores: ingestStores.provider,
        emit: () => {},
        getCollectionMode: () => "disabled",
        catchupPollMs: null,
        cooperativeDelay: noopCooperativeDelay,
        deleteSessionRow,
        listExistingSessionIds: async () => new Set<string>([burstSessionId]),
        onBootImportComplete: () => resolveBoot?.(),
        collectors: [collector],
      });

    const boot0 = new Promise<void>((resolve) => {
      resolveBoot = resolve;
    });
    const seed = makeManager();
    seed.start();
    await boot0;
    await seed.stop();

    writeFileSync(newSource, "{}\n");
    listSources = [burstSource, newSource];
    const manager = makeManager();

    manager.start();
    await waitUntil(() => releaseFirstDelete !== undefined);
    assert.equal(
      deleteCalls,
      1,
      "gen 1 is parked in the folded-child delete loop"
    );

    await manager.stop();
    assert.deepEqual(
      manager.getIngestProgress().byHarness,
      [],
      "stop() clears ingestProgress"
    );

    const boot2 = new Promise<void>((resolve) => {
      resolveBoot = resolve;
    });
    manager.start();
    await boot2;
    const afterRestart = manager.getIngestProgress();
    const restartEntry = afterRestart.byHarness.find(
      (h) => h.harness === "codex"
    );
    assert.ok(
      restartEntry,
      "restart generation tracks its own first-pass progress"
    );
    assert.equal(
      restartEntry?.processed,
      restartEntry?.total,
      "restart generation settled to 100%"
    );

    releaseFirstDelete?.();
    await new Promise((resolve) => setTimeout(resolve, 20));

    const afterResume = manager.getIngestProgress();
    const resumedEntry = afterResume.byHarness.find(
      (h) => h.harness === "codex"
    );
    assert.ok(
      resumedEntry,
      "live progress entry survives the stale generation resuming"
    );
    assert.equal(
      resumedEntry?.processed,
      resumedEntry?.total,
      "stale generation did not clobber the live entry back to processed:0"
    );
    assert.equal(
      afterResume.total > 0 && afterResume.processed < afterResume.total,
      false,
      "no false in-progress import state after the stale generation resumes"
    );

    await manager.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
