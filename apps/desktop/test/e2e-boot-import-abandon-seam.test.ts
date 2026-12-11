import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "vitest";
import { CollectorManager } from "../src/main/collectors/engine/collector-manager.js";
import {
  createE2eBootImportAbandonFault,
  E2E_BOOT_IMPORT_ABANDON_ENV,
  E2E_BOOT_IMPORT_ABANDON_MAX_PASSES,
  e2eBootImportAbandonPasses,
} from "../src/main/collectors/engine/e2e-boot-import-abandon-seam.js";
import type { Harness } from "../src/main/collectors/types.js";
import { isRecoverableDbHostExitError } from "../src/shared/db-host-exit-error.js";
import { deferred } from "./deferred.js";
import { makeSession } from "./helpers/collector-manager-fixtures.js";

const PACKAGED = true;
const UNPACKAGED = false;

const PASSES_TO_EXHAUST = 4;

test("the seam stays closed for a packaged build, whatever the environment says", () => {
  assert.equal(
    e2eBootImportAbandonPasses(
      { [E2E_BOOT_IMPORT_ABANDON_ENV]: "4" },
      PACKAGED
    ),
    null,
    "process.env is inherited by a packaged client, so the env var alone must never arm a real first-launch import"
  );
});

test("the seam stays closed for every value that is not a small positive integer", () => {
  for (const raw of ["", " ", "0", "-1", "4x", "4.9", " 4", "+4", "0x4", "e"]) {
    assert.equal(
      e2eBootImportAbandonPasses(
        { [E2E_BOOT_IMPORT_ABANDON_ENV]: raw },
        UNPACKAGED
      ),
      null,
      `"${raw}" is not a pass count; a lenient parse would run a spec against a budget its author did not write`
    );
  }
  assert.equal(
    e2eBootImportAbandonPasses({}, UNPACKAGED),
    null,
    "an absent variable is the production state and must arm nothing"
  );
  assert.equal(
    e2eBootImportAbandonPasses(
      {
        [E2E_BOOT_IMPORT_ABANDON_ENV]: String(
          E2E_BOOT_IMPORT_ABANDON_MAX_PASSES + 1
        ),
      },
      UNPACKAGED
    ),
    null,
    "a count past the ceiling is refused at the gate rather than accepted and silently harmless, since injections past the terminal are never consumed"
  );
});

test("the seam arms for an unpackaged build named an in-range count", () => {
  assert.equal(
    e2eBootImportAbandonPasses(
      { [E2E_BOOT_IMPORT_ABANDON_ENV]: "4" },
      UNPACKAGED
    ),
    4
  );
  assert.equal(
    e2eBootImportAbandonPasses(
      {
        [E2E_BOOT_IMPORT_ABANDON_ENV]: String(
          E2E_BOOT_IMPORT_ABANDON_MAX_PASSES
        ),
      },
      UNPACKAGED
    ),
    E2E_BOOT_IMPORT_ABANDON_MAX_PASSES,
    "the ceiling itself is in range; rejecting it would make the exported bound a lie by one"
  );
});

test("the fault throws a RECOVERABLE db-host exit exactly N times, then goes inert", () => {
  const fault = createE2eBootImportAbandonFault(3);
  for (let call = 1; call <= 3; call++) {
    const thrown = captureThrow(() => fault("claude"));
    assert.ok(thrown, `call ${call} must throw while the budget lasts`);
    assert.equal(
      isRecoverableDbHostExitError(thrown),
      true,
      "only `restartScheduled: true` classifies as `passCompleted: false`; an unrecoverable exit would be read as a COMPLETED pass and drive nothing"
    );
  }
  assert.equal(
    captureThrow(() => fault("claude")),
    null,
    "a spent budget must leave a WORKING app behind, so the pass after the terminal imports the corpus normally"
  );
});

test("each harness gets its own budget, because the budget it mirrors is per harness", () => {
  const fault = createE2eBootImportAbandonFault(1);

  assert.ok(
    captureThrow(() => fault("claude")),
    "claude's first invocation spends claude's budget"
  );
  assert.ok(
    captureThrow(() => fault("codex")),
    "codex must still have its own budget; a shared counter would have gone inert here and left claude one abandon short of nothing"
  );
  assert.equal(
    captureThrow(() => fault("claude")),
    null,
    "and each harness's budget is still spent exactly once"
  );
});

test("the seam drives a real boot import to its degraded terminal in exactly the production budget", async () => {
  const run = await runBootImportWithAbandons(PASSES_TO_EXHAUST);

  assert.equal(
    run.progress.retriesExhausted,
    true,
    "the whole point of the spec this seam feeds: the boot import must actually reach `RetriesExhausted`, or the coverage has been deleted rather than stabilized"
  );
  assert.equal(
    run.progress.complete,
    false,
    "ISS-6207's defect was precisely a spent budget arriving as a completed import"
  );
  assert.equal(
    run.progress.timedOut,
    false,
    "the import SETTLED; folding in the watchdog's terminal would make this case pass for the other ticket's reason"
  );
  assert.equal(
    run.completeCalls,
    0,
    "completion fires post-boot maintenance and the cloud-read cutover over sources that were never imported"
  );
});

test("one abandon short of the budget completes instead, so the terminal is earned and not assumed", async () => {
  const run = await runBootImportWithAbandons(PASSES_TO_EXHAUST - 1);

  assert.equal(
    run.progress.retriesExhausted,
    false,
    "the budget tolerates this many consecutive abandons; reporting the terminal here would mean the counter is off by one in the direction that shows the user a give-up state on a recoverable import"
  );
  assert.equal(
    run.progress.complete,
    true,
    "the re-driven pass imported the corpus, so the boot import genuinely finished"
  );
});

test("two harnesses each reach the terminal, because the budget is keyed per harness", async () => {
  const run = await runBootImportWithAbandons(PASSES_TO_EXHAUST, [
    "codex",
    "claude",
  ]);

  assert.equal(
    run.progress.retriesExhausted,
    true,
    "with a shared countdown the four injections split across the two harnesses, neither reaches four CONSECUTIVE abandons, and both imports settle complete — the seam would then be simulating a condition the product cannot actually be in"
  );
  assert.equal(
    run.progress.complete,
    false,
    "and the degraded terminal must still refuse completion with sources left behind"
  );
});

type BootImportRun = {
  completeCalls: number;
  progress: ReturnType<CollectorManager["getIngestProgress"]>;
};

async function runBootImportWithAbandons(
  abandons: number,
  harnessKeys: readonly Harness[] = ["codex"]
): Promise<BootImportRun> {
  const dir = mkdtempSync(join(tmpdir(), "iss-8982-abandon-seam-"));
  const sourcesFor = (key: Harness) =>
    ["a", "b", "c"].map((name) => {
      const source = join(dir, `${key}-${name}.jsonl`);
      writeFileSync(source, "{}\n");
      return source;
    });
  const settled = deferred();
  let completeCalls = 0;
  try {
    const manager = new CollectorManager({
      importer: {
        importSession: () => ({ skipped: false, reactivated: false }),
      },
      stateDir: dir,
      emit: () => {},
      getCollectionMode: () => "watcher",
      historicalImportDelayMs: 0,
      catchupPollMs: null,
      log: () => {},
      onBootImportComplete: () => {
        completeCalls++;
        settled.resolve();
      },
      onBootImportRetriesExhausted: () => settled.resolve(),
      e2eAbandonHistoricalPass: createE2eBootImportAbandonFault(abandons),
      collectors: harnessKeys.map((key) => {
        const sources = sourcesFor(key);
        return {
          key,
          cacheName: key,
          allowUnscopedSourceAdmission: true,
          watchRoots: () => [],
          watchMatch: () => true,
          listSources: () => sources,
          parse: (source: string) =>
            Promise.resolve([makeSession(`session-${source}`)]),
        };
      }),
    });
    manager.start();
    try {
      await settled.promise;
      return { completeCalls, progress: manager.getIngestProgress() };
    } finally {
      await manager.stop();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function captureThrow(invoke: () => void): unknown {
  try {
    invoke();
  } catch (error) {
    return error;
  }
  return null;
}
