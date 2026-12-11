import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import {
  type CollectionMode,
  type CollectorEnabledState,
  getActiveCollectionMode,
  type HooksInstalledState,
} from "../src/main/collectors/engine/collection-mode.js";
import { CollectorManager } from "../src/main/collectors/engine/collector-manager.js";
import { createMutualExclusivityMonitor } from "../src/main/collectors/engine/mutual-exclusivity-monitor.js";
import type {
  Harness,
  HarnessCollector,
  NormalizedSession,
} from "../src/main/collectors/types.js";
import { COLLECTION_VIOLATION_SESSION_PREFIX } from "../src/main/database/db-constants.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { waitUntil } from "./helpers/collector-manager-fixtures.js";
import {
  makeSession as baseSession,
  fakeCollector,
} from "./normalized-session-test-utils.js";
import { waitForCondition } from "./wait-for-condition.js";

const HOOKS_ON: HooksInstalledState = { claude: true };
const HOOKS_OFF: HooksInstalledState = { claude: false };

test("AC-001.1: Claude follows its hook config", () => {
  assert.equal(getActiveCollectionMode("claude", HOOKS_ON), "hooks");
  assert.equal(getActiveCollectionMode("claude", HOOKS_OFF), "watcher");
});

test("AC-001.1: watcher-only harnesses always watch regardless of hook flags", () => {
  for (const harness of ["codex", "cursor", "copilot", "opencode"] as const) {
    assert.equal(getActiveCollectionMode(harness, HOOKS_ON), "watcher");
    assert.equal(getActiveCollectionMode(harness, HOOKS_OFF), "watcher");
  }
});

test("AC-001.1: unknown harness is disabled (defensive default)", () => {
  assert.equal(
    getActiveCollectionMode("mystery" as Harness, HOOKS_OFF),
    "disabled" satisfies CollectionMode
  );
});

test("FEA-3741: an explicit per-tool disable resolves to 'disabled' regardless of hook/watcher state", () => {
  const claudeOff: CollectorEnabledState = { claude: false };
  assert.equal(
    getActiveCollectionMode("claude", HOOKS_ON, claudeOff),
    "disabled" satisfies CollectionMode
  );
  assert.equal(
    getActiveCollectionMode("cursor", HOOKS_OFF, { cursor: false }),
    "disabled" satisfies CollectionMode
  );
  assert.equal(
    getActiveCollectionMode("copilot", HOOKS_OFF, { copilot: false }),
    "disabled" satisfies CollectionMode
  );
});

test("FEA-3741: a toggle only disables its own harness; others keep their normal mode", () => {
  const onlyClaudeOff: CollectorEnabledState = { claude: false };
  assert.equal(
    getActiveCollectionMode("claude", HOOKS_ON, onlyClaudeOff),
    "disabled"
  );
  assert.equal(
    getActiveCollectionMode("cursor", HOOKS_ON, onlyClaudeOff),
    "watcher"
  );
  assert.equal(
    getActiveCollectionMode("copilot", HOOKS_ON, onlyClaudeOff),
    "watcher"
  );
});

test("FEA-3741: omitting the enabled state (or an explicit true) preserves always-on defaults", () => {
  assert.equal(getActiveCollectionMode("claude", HOOKS_ON), "hooks");
  assert.equal(getActiveCollectionMode("cursor", HOOKS_OFF), "watcher");
  const allOn: CollectorEnabledState = {
    claude: true,
    cursor: true,
    copilot: true,
  };
  assert.equal(getActiveCollectionMode("claude", HOOKS_OFF, allOn), "watcher");
  assert.equal(getActiveCollectionMode("copilot", HOOKS_OFF, allOn), "watcher");
});

test("monitor: a single channel never reports a violation", () => {
  const violations: [Harness, string][] = [];
  const monitor = createMutualExclusivityMonitor({
    onViolation: (h, s) => violations.push([h, s]),
  });
  monitor.record("codex", "s1", "hooks");
  monitor.record("codex", "s1", "hooks");
  monitor.record("codex", "s2", "watcher");
  assert.equal(violations.length, 0);
});

test("monitor: both channels report exactly one violation per key, order-independent", () => {
  const violations: [Harness, string][] = [];
  const monitor = createMutualExclusivityMonitor({
    onViolation: (h, s) => violations.push([h, s]),
  });
  monitor.record("codex", "s1", "watcher");
  monitor.record("codex", "s1", "hooks");
  monitor.record("codex", "s2", "hooks");
  monitor.record("codex", "s2", "watcher");
  monitor.record("codex", "s1", "watcher");
  monitor.record("codex", "s1", "hooks");

  assert.deepEqual(violations, [
    ["codex", "s1"],
    ["codex", "s2"],
  ]);
});

test("monitor: same session id under different harnesses is keyed separately", () => {
  const violations: [Harness, string][] = [];
  const monitor = createMutualExclusivityMonitor({
    onViolation: (h, s) => violations.push([h, s]),
  });
  monitor.record("codex", "shared", "hooks");
  monitor.record("claude", "shared", "watcher");
  assert.equal(violations.length, 0);
});

test("monitor: empty/nullish session ids are ignored", () => {
  const violations: [Harness, string][] = [];
  const monitor = createMutualExclusivityMonitor({
    onViolation: (h, s) => violations.push([h, s]),
  });
  monitor.record("codex", "", "hooks");
  monitor.record("codex", null, "watcher");
  monitor.record("codex", undefined, "hooks");
  assert.equal(violations.length, 0);
});

test("monitor: reset() clears state so a mode transition is not a violation", () => {
  const violations: [Harness, string][] = [];
  const monitor = createMutualExclusivityMonitor({
    onViolation: (h, s) => violations.push([h, s]),
  });
  monitor.record("codex", "s1", "watcher");
  monitor.reset();
  monitor.record("codex", "s1", "hooks");
  assert.equal(violations.length, 0, "cross-reset emissions must not collide");
});

test("AC-001.2: Codex hooks ⇒ no live watcher, boot import still runs", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "collection-mode-codex-"));
  const imported: string[] = [];
  const watcherEmissions: [Harness, string][] = [];
  try {
    const manager = new CollectorManager({
      importer: {
        importSession: (session) => {
          imported.push(session.sessionId);
          return { skipped: false, reactivated: false };
        },
      },
      stateDir: dir,
      emit: () => {},
      getCollectionMode: (harness) =>
        harness === "codex" ? "hooks" : "watcher",
      onWatcherEmission: (harness, sessionId) =>
        watcherEmissions.push([harness, sessionId]),
      collectors: [
        fakeCollector("codex", {
          sources: ["codex.jsonl"],
          sessions: [makeSession("codex-session")],
        }),
      ],
    });

    manager.start();
    await waitUntil(() => imported.length === 1);
    await manager.stop();

    assert.deepEqual(imported, ["codex-session"]);
    assert.deepEqual(watcherEmissions, []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("AC-001.4: watcher-mode harness imports AND reports a watcher emission", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "collection-mode-watch-"));
  const imported: string[] = [];
  const watcherEmissions: [Harness, string][] = [];
  try {
    const manager = new CollectorManager({
      importer: {
        importSession: (session) => {
          imported.push(session.sessionId);
          return { skipped: false, reactivated: false };
        },
      },
      stateDir: dir,
      emit: () => {},
      getCollectionMode: () => "watcher",
      onWatcherEmission: (harness, sessionId) =>
        watcherEmissions.push([harness, sessionId]),
      collectors: [
        fakeCollector("claude", {
          sources: ["claude.jsonl"],
          sessions: [makeSession("claude-session")],
        }),
      ],
    });

    manager.start();
    await waitUntil(() => imported.length === 1);
    await manager.stop();

    assert.deepEqual(imported, ["claude-session"]);
    assert.deepEqual(watcherEmissions, [["claude", "claude-session"]]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-3741: isCollectorEnabled=false skips the harness entirely (no watcher, no tool-home import)", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "collection-mode-off-"));
  const imported: string[] = [];
  const watcherEmissions: [Harness, string][] = [];
  const cursorToolHomeWalks: ToolHomeWalk[] = [];
  const cursor = countingToolHomeWalks(
    fakeCollector("cursor", {
      sources: ["cursor.jsonl"],
      sessions: [makeSession("cursor-session")],
    }),
    (walk) => cursorToolHomeWalks.push(walk)
  );
  try {
    const manager = new CollectorManager({
      importer: {
        importSession: (session) => {
          imported.push(session.sessionId);
          return { skipped: false, reactivated: false };
        },
      },
      stateDir: dir,
      emit: () => {},
      getCollectionMode: () => "watcher",
      isCollectorEnabled: (harness) => harness !== "cursor",
      onWatcherEmission: (harness, sessionId) =>
        watcherEmissions.push([harness, sessionId]),
      collectors: [
        fakeCollector("claude", {
          sources: ["claude.jsonl"],
          sessions: [makeSession("claude-session")],
        }),
        cursor,
      ],
    });

    manager.start();
    await waitUntil(() => imported.length === 1);
    await waitUntil(() => manager.getIngestProgress().complete);
    await manager.stop();

    assert.deepEqual(cursorToolHomeWalks, []);
    assert.deepEqual(imported, ["claude-session"]);
    assert.deepEqual(watcherEmissions, [["claude", "claude-session"]]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-3741: omitting isCollectorEnabled keeps every harness on (always-on default)", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "collection-mode-default-"));
  const imported: string[] = [];
  try {
    const manager = new CollectorManager({
      importer: {
        importSession: (session) => {
          imported.push(session.sessionId);
          return { skipped: false, reactivated: false };
        },
      },
      stateDir: dir,
      emit: () => {},
      getCollectionMode: () => "watcher",
      onWatcherEmission: () => {},
      collectors: [
        fakeCollector("cursor", {
          sources: ["cursor.jsonl"],
          sessions: [makeSession("cursor-session")],
        }),
      ],
    });

    manager.start();
    await waitUntil(() => imported.length === 1);
    await manager.stop();

    assert.deepEqual(imported, ["cursor-session"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("AC-001.3: cross-channel collision writes exactly one violation row; single-channel writes none", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "collection-mode-db-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  const db = await openSqliteAgentDatabase({
    dataDir,
    detectBillingMode: () => "metered_api",
    now: () => "2026-06-16T12:00:00.000Z",
  });
  try {
    const monitor = createMutualExclusivityMonitor({
      onViolation: (harness, sessionId) =>
        db.recordCollectionModeViolation(harness, sessionId),
    });

    monitor.record("codex", "sentinel-collide", "hooks");
    monitor.record("codex", "sentinel-collide", "watcher");
    monitor.record("codex", "sentinel-solo", "hooks");

    await waitForRows(db, 1);

    const rows = await violationRows(db);
    assert.equal(rows.length, 1, "exactly one violation row");
    assert.equal(rows[0].summary, "codex", "harness recorded as summary");
    assert.equal(
      rows[0].session_id,
      `${COLLECTION_VIOLATION_SESSION_PREFIX}codex:sentinel-collide`
    );
    assert.deepEqual(JSON.parse(rows[0].data as string), {
      harness: "codex",
      externalSessionId: "sentinel-collide",
    });

    await db.recordCollectionModeViolation("codex", "sentinel-collide");
    assert.equal((await violationRows(db)).length, 1, "still exactly one row");
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("AC-001.3: violation row survives a per-session rebuild (synthetic session_id)", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "collection-mode-rebuild-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  const db = await openSqliteAgentDatabase({
    dataDir,
    detectBillingMode: () => "metered_api",
    now: () => "2026-06-16T12:00:00.000Z",
  });
  try {
    await db.recordCollectionModeViolation("codex", "sess-rebuilt");
    assert.equal((await violationRows(db)).length, 1, "violation written");

    await db.rebuildSessionFromParse(makeSession("sess-rebuilt"), "codex");

    assert.equal(
      (await violationRows(db)).length,
      1,
      "violation row persists across the real session's rebuild"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("AC-001.3: normal operation writes zero violation rows", async () => {
  const dir = await mkdtemp(
    path.join(os.tmpdir(), "collection-mode-db-clean-")
  );
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  const db = await openSqliteAgentDatabase({
    dataDir,
    detectBillingMode: () => "metered_api",
    now: () => "2026-06-16T12:00:00.000Z",
  });
  try {
    let violationCallbacks = 0;
    const monitor = createMutualExclusivityMonitor({
      onViolation: (harness, sessionId) => {
        violationCallbacks++;
        return db.recordCollectionModeViolation(harness, sessionId);
      },
    });
    monitor.record("codex", "a", "hooks");
    monitor.record("codex", "b", "hooks");
    monitor.record("claude", "c", "watcher");
    assert.equal(
      violationCallbacks,
      0,
      "disjoint channels fire no violation callback, so no write is issued"
    );
    assert.equal((await violationRows(db)).length, 0);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

type CollectorManagerWatchDirectory = ConstructorParameters<
  typeof CollectorManager
>[0]["watchDirectory"];

function fakeWatchDirectory() {
  const listeners: Array<{ root: string; fire: (filename: string) => void }> =
    [];
  const watchDirectory: NonNullable<CollectorManagerWatchDirectory> = (
    root,
    listener
  ) => {
    listeners.push({ root, fire: (filename) => listener("change", filename) });
    return { on: () => undefined, close: () => undefined };
  };
  return { listeners, watchDirectory };
}

test("FEA-3640: a real live-watcher event reports transcript activity with the changed source", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "collection-mode-tsact-"));
  const activity: [Harness, string, string][] = [];
  try {
    const source = path.join(dir, "rollout-9.jsonl");
    await writeFile(source, "{}\n");
    const watch = fakeWatchDirectory();
    const manager = new CollectorManager({
      importer: {
        importSession: () => ({ skipped: false, reactivated: false }),
      },
      stateDir: dir,
      emit: () => {},
      getCollectionMode: () => "watcher",
      watchDirectory: watch.watchDirectory,
      onLiveTranscriptActivity: (harness, sessionId, sourcePath) =>
        activity.push([harness, sessionId, sourcePath]),
      collectors: [
        fakeCollector("codex", {
          sources: [],
          sessions: [makeSession("rollout-9")],
          watchRoots: [dir],
        }),
      ],
    });

    manager.start();
    await waitUntil(() => watch.listeners.length === 1);
    for (const listener of watch.listeners) {
      listener.fire("rollout-9.jsonl");
    }
    await waitUntil(() => activity.length === 1);
    await manager.stop();

    assert.deepEqual(activity, [["codex", "rollout-9", source]]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-3640: a watcher-mode STARTUP/catch-up import reports no transcript activity", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "collection-mode-tssweep-"));
  const imported: string[] = [];
  const activity: [Harness, string, string][] = [];
  try {
    const manager = new CollectorManager({
      importer: {
        importSession: (session) => {
          imported.push(session.sessionId);
          return { skipped: false, reactivated: false };
        },
      },
      stateDir: dir,
      emit: () => {},
      getCollectionMode: () => "watcher",
      onLiveTranscriptActivity: (harness, sessionId, sourcePath) =>
        activity.push([harness, sessionId, sourcePath]),
      collectors: [
        fakeCollector("codex", {
          sources: ["rollout-9.jsonl"],
          sessions: [makeSession("rollout-9")],
        }),
      ],
    });

    manager.start();
    await waitUntil(() => imported.length === 1);
    await manager.stop();

    assert.deepEqual(imported, ["rollout-9"]);
    assert.deepEqual(activity, []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-3640: a hooks-mode (boot-only) import reports no transcript activity", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "collection-mode-tsboot-"));
  const imported: string[] = [];
  const activity: [Harness, string, string][] = [];
  try {
    const manager = new CollectorManager({
      importer: {
        importSession: (session) => {
          imported.push(session.sessionId);
          return { skipped: false, reactivated: false };
        },
      },
      stateDir: dir,
      emit: () => {},
      getCollectionMode: () => "hooks",
      onLiveTranscriptActivity: (harness, sessionId, sourcePath) =>
        activity.push([harness, sessionId, sourcePath]),
      collectors: [
        fakeCollector("claude", {
          sources: ["claude.jsonl"],
          sessions: [makeSession("claude-session")],
        }),
      ],
    });

    manager.start();
    await waitUntil(() => imported.length === 1);
    await manager.stop();

    assert.deepEqual(imported, ["claude-session"]);
    assert.deepEqual(activity, []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-3640: a throwing transcript-activity sink never fails the import", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "collection-mode-tsthrow-"));
  const imported: string[] = [];
  try {
    const source = path.join(dir, "rollout-9.jsonl");
    await writeFile(source, "{}\n");
    const watch = fakeWatchDirectory();
    const manager = new CollectorManager({
      importer: {
        importSession: (session) => {
          imported.push(session.sessionId);
          return { skipped: false, reactivated: false };
        },
      },
      stateDir: dir,
      emit: () => {},
      getCollectionMode: () => "watcher",
      watchDirectory: watch.watchDirectory,
      onLiveTranscriptActivity: () => {
        throw new Error("transcript lane exploded");
      },
      collectors: [
        fakeCollector("codex", {
          sources: [],
          sessions: [makeSession("rollout-9")],
          watchRoots: [dir],
        }),
      ],
    });

    manager.start();
    await waitUntil(() => watch.listeners.length === 1);
    for (const listener of watch.listeners) {
      listener.fire("rollout-9.jsonl");
    }
    await waitUntil(() => imported.length === 1);
    await manager.stop();

    assert.deepEqual(imported, ["rollout-9"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

type ViolationRow = {
  session_id: string;
  summary: string | null;
  data: string | null;
};

async function violationRows(
  db: Awaited<ReturnType<typeof openSqliteAgentDatabase>>
): Promise<ViolationRow[]> {
  const result = await db.prisma.client.$queryRawUnsafe<ViolationRow[]>(
    "SELECT session_id, summary, data FROM events WHERE event_type = $1 ORDER BY session_id ASC",
    "mutual_exclusivity_violation"
  );
  return result;
}

function waitForRows(
  db: Awaited<ReturnType<typeof openSqliteAgentDatabase>>,
  expected: number
): Promise<void> {
  return waitForCondition(
    async () => (await violationRows(db)).length >= expected,
    2000,
    10,
    "timed out waiting for violation row"
  );
}

function makeSession(sessionId: string): NormalizedSession {
  return baseSession({
    sessionId,
    cwd: "/sandbox/project",
    model: "gpt-5",
    startedAt: "2026-06-16T12:00:00.000Z",
    endedAt: "2026-06-16T12:05:00.000Z",
    userMessages: 1,
    assistantMessages: 1,
    entrypoint: "codex",
  });
}

type ToolHomeWalk = "watchRoots" | "listSources";

function countingToolHomeWalks(
  collector: HarnessCollector,
  onWalk: (walk: ToolHomeWalk) => void
): HarnessCollector {
  return {
    ...collector,
    watchRoots: () => {
      onWalk("watchRoots");
      return collector.watchRoots();
    },
    listSources: () => {
      onWalk("listSources");
      return collector.listSources();
    },
  };
}
