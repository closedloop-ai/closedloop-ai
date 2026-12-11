import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Harness } from "@repo/lib/harness/types";
import { afterEach, test } from "vitest";
import { CollectorManager } from "../src/main/collectors/engine/collector-manager.js";
import type { HarnessCollector } from "../src/main/collectors/types.js";
import {
  noopCooperativeDelay,
  type RecordingDirectoryWatcher,
  recordingFsWatcher,
} from "./helpers/collector-manager-fixtures.js";
import { nodeTestTimers } from "./support/node-test-fake-timers.js";

afterEach(() => {
  nodeTestTimers.reset();
});

test("ISS-8600: onWatchLost reaches the watcher CollectorManager constructs, bound to that collector's harness", async () => {
  const dir = mkdtempSync(join(tmpdir(), "collector-manager-watch-lost-"));
  const lostRoot = join(dir, "copilot-sessions");
  const liveRoot = join(dir, "claude-sessions");
  mkdirSync(lostRoot, { recursive: true });
  mkdirSync(liveRoot, { recursive: true });
  try {
    nodeTestTimers.enable(["setTimeout", "setInterval"]);
    const handles = new Map<string, RecordingDirectoryWatcher>();
    const lost: Harness[] = [];
    const manager = new CollectorManager({
      importer: {
        importSession: () =>
          Promise.resolve({ skipped: false, reactivated: false }),
      },
      stateDir: join(dir, "state"),
      emit: () => undefined,
      getCollectionMode: () => "watcher",
      historicalImportDelayMs: null,
      cooperativeDelay: noopCooperativeDelay,
      watchDirectory: (root) => {
        const handle = recordingFsWatcher();
        handles.set(root, handle);
        return handle;
      },
      onWatchLost: (harness) => lost.push(harness),
      collectors: [
        watchedCollector("copilot", lostRoot),
        watchedCollector("claude", liveRoot),
      ],
    });

    manager.start();
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(
      [...handles.keys()],
      [lostRoot, liveRoot],
      "both collectors' roots must attach first"
    );
    assert.deepEqual(lost, [], "a live watch has lost nothing yet");

    handles.get(lostRoot)?.emitError(new Error("EMFILE"));
    rmSync(lostRoot, { recursive: true, force: true });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(lost, [], "a loop still retrying has lost nothing yet");

    nodeTestTimers.tick(6 * 60_000);
    await new Promise((resolve) => setImmediate(resolve));

    assert.deepEqual(
      lost,
      ["copilot"],
      "the manager's sink must fire once, carrying the harness whose watch died"
    );
    assert.equal(
      handles.get(liveRoot)?.closeCount(),
      0,
      "the surviving collector's watch must not have been dropped"
    );

    await manager.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function watchedCollector(key: Harness, root: string): HarnessCollector {
  return {
    key,
    cacheName: key,
    allowUnscopedSourceAdmission: true,
    watchRoots: () => [root],
    watchMatch: () => true,
    listSources: () => [],
    parse: () => Promise.resolve([]),
  };
}
