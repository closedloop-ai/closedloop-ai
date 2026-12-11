import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "vitest";
import { CollectorManager } from "../src/main/collectors/engine/collector-manager.js";
import { makeSession } from "./normalized-session-test-utils.js";

async function noopCooperativeDelay(): Promise<void> {}

test("CollectorManager stop() clears stranded ingestProgress but preserves the first-pass gate, so a mid-session restart of an already-imported machine does not report false first-pass/importing state", async () => {
  const dir = mkdtempSync(join(tmpdir(), "collector-manager-stop-progress-"));
  try {
    const sources: string[] = [];
    for (let i = 0; i < 2; i++) {
      const source = join(dir, `codex-${i}.jsonl`);
      writeFileSync(source, "{}\n");
      sources.push(source);
    }
    let resolveBootComplete: (() => void) | undefined;
    const nextBootComplete = () =>
      new Promise<void>((resolve) => {
        resolveBootComplete = resolve;
      });
    let bootComplete = nextBootComplete();

    const manager = new CollectorManager({
      importer: {
        importSession: async () => ({ skipped: false, reactivated: false }),
      },
      stateDir: join(dir, "state"),
      emit: () => {},
      getCollectionMode: () => "disabled",
      cooperativeDelay: noopCooperativeDelay,
      onBootImportComplete: () => resolveBootComplete?.(),
      collectors: [
        {
          key: "codex",
          cacheName: "codex",
          allowUnscopedSourceAdmission: true,
          watchRoots: () => [],
          watchMatch: () => true,
          listSources: () => [...sources],
          parse: async (source) => [
            makeSession({ sessionId: `session-${source}` }),
          ],
        },
      ],
    });

    manager.start();
    await bootComplete;
    assert.deepEqual(manager.getIngestProgress(), {
      byHarness: [{ harness: "codex", total: 2, processed: 2 }],
      total: 2,
      processed: 2,
      preparing: false,
      drained: true,
      importParked: false,
      complete: true,
      timedOut: false,
      retriesExhausted: false,
      quarantinedByStage: { import: 0, parse: 0 },
      quarantinedCount: 0,
    });

    await manager.stop();
    assert.deepEqual(
      manager.getIngestProgress().byHarness,
      [],
      "stop() clears the stranded first-pass progress entry"
    );
    assert.equal(manager.getIngestProgress().total, 0);

    bootComplete = nextBootComplete();
    manager.start();
    await bootComplete;
    const zeroPending = manager.getIngestProgress();
    assert.deepEqual(
      zeroPending.byHarness,
      [],
      "zero-pending restart reports no first-pass progress"
    );
    assert.equal(zeroPending.total, 0);
    assert.equal(
      zeroPending.preparing,
      false,
      "zero-pending restart does not flash preparing"
    );

    await manager.stop();

    const restartSource = join(dir, "codex-restart.jsonl");
    writeFileSync(restartSource, "{}\n");
    sources.push(restartSource);

    bootComplete = nextBootComplete();
    manager.start();
    await bootComplete;
    const catchUp = manager.getIngestProgress();
    assert.deepEqual(
      catchUp.byHarness,
      [],
      "preserved first-pass gate keeps a mid-session catch-up out of first-pass progress"
    );
    assert.equal(catchUp.total, 0);
    assert.equal(catchUp.processed, 0);
    assert.equal(
      catchUp.preparing,
      false,
      "catch-up on an already-imported harness does not flash preparing"
    );

    await manager.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
