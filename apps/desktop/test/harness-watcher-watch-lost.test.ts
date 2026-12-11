import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "vitest";
import { createHarnessWatcher } from "../src/main/collectors/engine/watcher.js";
import {
  type RecordingDirectoryWatcher,
  recordingFsWatcher,
} from "./helpers/collector-manager-fixtures.js";
import { nodeTestTimers } from "./support/node-test-fake-timers.js";

afterEach(() => {
  nodeTestTimers.reset();
});

test("ISS-8600: exhausting the fast re-attach loop reports watch-lost exactly once", async () => {
  const parent = mkdtempSync(join(tmpdir(), "harness-watcher-watch-lost-"));
  const root = join(parent, "sessions");
  mkdirSync(root, { recursive: true });
  try {
    nodeTestTimers.enable(["setTimeout", "setInterval"]);
    const handles: RecordingDirectoryWatcher[] = [];
    let watchLost = 0;
    const watcher = createHarnessWatcher({
      roots: () => [root],
      match: (filename) => filename.endsWith(".jsonl"),
      runInitialImport: false,
      catchupPollMs: null,
      watchDirectory: () => {
        const handle = recordingFsWatcher();
        handles.push(handle);
        return handle;
      },
      runImport: () => Promise.resolve(undefined),
      onWatchLost: () => {
        watchLost += 1;
      },
    });

    await watcher.start();
    assert.equal(handles.length, 1, "the root must hold a live watch first");

    handles[0]?.emitError(new Error("EMFILE"));
    rmSync(root, { recursive: true, force: true });

    nodeTestTimers.tick(74 * 4000);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(
      watchLost,
      0,
      "a loop still retrying has not lost the watch yet"
    );

    nodeTestTimers.tick(6 * 60_000);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(watchLost, 1, "giving up must report watch-lost");

    nodeTestTimers.tick(6 * 60_000);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(watchLost, 1, "exhaustion must report once, not per tick");

    watcher.stop();
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test("ISS-8600: an existing root whose watch never arms reports watch-lost", async () => {
  const dir = mkdtempSync(join(tmpdir(), "harness-watcher-arm-throws-"));
  try {
    nodeTestTimers.enable(["setTimeout", "setInterval"]);
    const logs: string[] = [];
    let attachAttempts = 0;
    let watchLost = 0;
    const watcher = createHarnessWatcher({
      roots: () => [dir],
      match: (filename) => filename.endsWith(".jsonl"),
      runInitialImport: false,
      catchupPollMs: null,
      watchDirectory: () => {
        attachAttempts += 1;
        throw new Error("EMFILE: too many open files");
      },
      runImport: () => Promise.resolve(undefined),
      onWatchLost: () => {
        watchLost += 1;
      },
      log: (message) => logs.push(message),
    });

    await watcher.start();
    assert.equal(attachAttempts, 1, "an existing root must be attempted");
    assert.equal(
      logs.filter((message) => message.includes("could not be armed")).length,
      1,
      "a watch that cannot be armed must say so on the collector log"
    );

    nodeTestTimers.tick(74 * 4000);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(
      watchLost,
      0,
      "a loop still retrying has not given up on the watch yet"
    );
    assert.equal(
      logs.filter((message) => message.includes("could not be armed")).length,
      1,
      "the arm failure is logged on the transition, not once per retry tick"
    );

    nodeTestTimers.tick(6 * 60_000);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(
      watchLost,
      1,
      "an installed harness whose watch never armed must report watch-lost"
    );

    watcher.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ISS-8600: a root whose watch arms on a later retry reports nothing", async () => {
  const parent = mkdtempSync(join(tmpdir(), "harness-watcher-arm-recovers-"));
  const flappyRoot = join(parent, "live");
  const missingRoot = join(parent, "never");
  mkdirSync(flappyRoot, { recursive: true });
  try {
    nodeTestTimers.enable(["setTimeout", "setInterval"]);
    const handles: RecordingDirectoryWatcher[] = [];
    let armThrows = true;
    let watchLost = 0;
    const watcher = createHarnessWatcher({
      roots: () => [flappyRoot, missingRoot],
      match: (filename) => filename.endsWith(".jsonl"),
      runInitialImport: false,
      catchupPollMs: null,
      watchDirectory: () => {
        if (armThrows) {
          throw new Error("EMFILE: too many open files");
        }
        const handle = recordingFsWatcher();
        handles.push(handle);
        return handle;
      },
      runImport: () => Promise.resolve(undefined),
      onWatchLost: () => {
        watchLost += 1;
      },
    });

    await watcher.start();
    assert.equal(handles.length, 0, "the first arm must fail");

    armThrows = false;
    nodeTestTimers.tick(4000);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(handles.length, 1, "the retry must arm the watch");

    nodeTestTimers.tick(6 * 60_000);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(
      watchLost,
      0,
      "a watch that armed on a retry must never report itself lost"
    );

    watcher.stop();
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test("ISS-8600: a root installed after the loop exhausted still reports a watch it cannot arm", async () => {
  const parent = mkdtempSync(join(tmpdir(), "harness-watcher-late-install-"));
  const root = join(parent, "sessions");
  try {
    nodeTestTimers.enable(["setTimeout", "setInterval"]);
    const logs: string[] = [];
    let armAttempts = 0;
    let watchLost = 0;
    const watcher = createHarnessWatcher({
      roots: () => [root],
      match: (filename) => filename.endsWith(".jsonl"),
      runInitialImport: false,
      catchupPollMs: 60_000,
      watchDirectory: () => {
        armAttempts += 1;
        throw new Error("EMFILE: too many open files");
      },
      runImport: () => Promise.resolve(undefined),
      onWatchLost: () => {
        watchLost += 1;
      },
      log: (message) => logs.push(message),
    });

    await watcher.start();
    assert.equal(armAttempts, 0, "an absent root is never handed to fs.watch");

    nodeTestTimers.tick(6 * 60_000);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(
      watchLost,
      0,
      "exhausting on an uninstalled harness must stay silent"
    );

    mkdirSync(root, { recursive: true });
    nodeTestTimers.tick(60_000);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(armAttempts, 1, "the catch-up tick must attempt the new root");
    assert.equal(
      logs.filter((message) => message.includes("could not be armed")).length,
      1,
      "the arm failure must reach the collector log"
    );
    assert.equal(watchLost, 0, "the re-armed loop has not given up yet");

    nodeTestTimers.tick(6 * 60_000);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(
      watchLost,
      1,
      "a watch that cannot be armed after exhaustion must still be reported"
    );

    nodeTestTimers.tick(6 * 60_000);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(watchLost, 1, "one dead watch must report once, not per tick");

    watcher.stop();
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test("ISS-8600: a root that never appears stays silent through the same sequence", async () => {
  const parent = mkdtempSync(
    join(tmpdir(), "harness-watcher-never-installed-")
  );
  const missingRoot = join(parent, "sessions");
  try {
    nodeTestTimers.enable(["setTimeout", "setInterval"]);
    let armAttempts = 0;
    let watchLost = 0;
    const watcher = createHarnessWatcher({
      roots: () => [missingRoot],
      match: (filename) => filename.endsWith(".jsonl"),
      runInitialImport: false,
      catchupPollMs: 60_000,
      watchDirectory: () => {
        armAttempts += 1;
        throw new Error("EMFILE: too many open files");
      },
      runImport: () => Promise.resolve(undefined),
      onWatchLost: () => {
        watchLost += 1;
      },
    });

    await watcher.start();
    nodeTestTimers.tick(6 * 60_000);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(watchLost, 0, "exhaustion on an absent root reports nothing");

    nodeTestTimers.tick(60 * 60_000);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(armAttempts, 0, "an absent root is never handed to fs.watch");
    assert.equal(
      watchLost,
      0,
      "a harness that was never installed must never be reported"
    );

    watcher.stop();
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test("ISS-8600: a root that never existed reports nothing when the loop gives up", async () => {
  const parent = mkdtempSync(join(tmpdir(), "harness-watcher-never-attached-"));
  const missingRoot = join(parent, "sessions");
  try {
    nodeTestTimers.enable(["setTimeout", "setInterval"]);
    let watchLost = 0;
    const watcher = createHarnessWatcher({
      roots: () => [missingRoot],
      match: (filename) => filename.endsWith(".jsonl"),
      runInitialImport: false,
      catchupPollMs: null,
      watchDirectory: () => recordingFsWatcher(),
      runImport: () => Promise.resolve(undefined),
      onWatchLost: () => {
        watchLost += 1;
      },
    });

    await watcher.start();
    nodeTestTimers.tick(6 * 60_000);
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(
      watchLost,
      0,
      "a harness that never attached has no live delivery to lose"
    );

    watcher.stop();
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test("ISS-8600: a sibling root that never existed does not report the root that recovered", async () => {
  const parent = mkdtempSync(join(tmpdir(), "harness-watcher-mixed-roots-"));
  const liveRoot = join(parent, "live");
  const missingRoot = join(parent, "never");
  mkdirSync(liveRoot, { recursive: true });
  try {
    nodeTestTimers.enable(["setTimeout", "setInterval"]);
    const handles: RecordingDirectoryWatcher[] = [];
    let watchLost = 0;
    const watcher = createHarnessWatcher({
      roots: () => [liveRoot, missingRoot],
      match: (filename) => filename.endsWith(".jsonl"),
      runInitialImport: false,
      catchupPollMs: null,
      watchDirectory: () => {
        const handle = recordingFsWatcher();
        handles.push(handle);
        return handle;
      },
      runImport: () => Promise.resolve(undefined),
      onWatchLost: () => {
        watchLost += 1;
      },
    });

    await watcher.start();
    assert.equal(handles.length, 1, "only the root that exists can attach");

    handles[0]?.emitError(new Error("EMFILE"));
    nodeTestTimers.tick(4000);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(handles.length, 2, "the failed watch must re-attach");

    nodeTestTimers.tick(6 * 60_000);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(
      watchLost,
      0,
      "exhaustion driven by a never-existent sibling must report nothing"
    );

    watcher.stop();
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test("ISS-8600: a watch that fails and recovers inside the retry budget reports nothing", async () => {
  const dir = mkdtempSync(join(tmpdir(), "harness-watcher-watch-flap-"));
  try {
    nodeTestTimers.enable(["setTimeout", "setInterval"]);
    const handles: RecordingDirectoryWatcher[] = [];
    let watchLost = 0;
    const watcher = createHarnessWatcher({
      roots: () => [dir],
      match: (filename) => filename.endsWith(".jsonl"),
      runInitialImport: false,
      catchupPollMs: null,
      watchDirectory: () => {
        const handle = recordingFsWatcher();
        handles.push(handle);
        return handle;
      },
      runImport: () => Promise.resolve(undefined),
      onWatchLost: () => {
        watchLost += 1;
      },
    });

    await watcher.start();
    assert.equal(handles.length, 1, "the existing root must attach");

    handles[0]?.emitError(new Error("EMFILE"));
    nodeTestTimers.tick(4000);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(handles.length, 2, "the failed watch must re-attach");

    nodeTestTimers.tick(6 * 60_000);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(
      watchLost,
      0,
      "a watch that recovered must never report itself lost"
    );

    watcher.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ISS-8600: a throwing watch-lost sink does not break the retry loop", async () => {
  const parent = mkdtempSync(join(tmpdir(), "harness-watcher-sink-throws-"));
  const root = join(parent, "sessions");
  mkdirSync(root, { recursive: true });
  try {
    nodeTestTimers.enable(["setTimeout", "setInterval"]);
    const handles: RecordingDirectoryWatcher[] = [];
    const watcher = createHarnessWatcher({
      roots: () => [root],
      match: (filename) => filename.endsWith(".jsonl"),
      runInitialImport: false,
      catchupPollMs: 60_000,
      watchDirectory: () => {
        const handle = recordingFsWatcher();
        handles.push(handle);
        return handle;
      },
      runImport: () => Promise.resolve(undefined),
      onWatchLost: () => {
        throw new Error("telemetry seam exploded");
      },
    });

    await watcher.start();
    assert.equal(handles.length, 1, "the root must hold a live watch first");

    handles[0]?.emitError(new Error("EMFILE"));
    rmSync(root, { recursive: true, force: true });
    nodeTestTimers.tick(6 * 60_000);
    await new Promise((resolve) => setImmediate(resolve));

    mkdirSync(root, { recursive: true });
    nodeTestTimers.tick(60_000);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(
      handles.length,
      2,
      "a throwing telemetry sink must not stop the catch-up poll re-attaching"
    );

    watcher.stop();
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});
