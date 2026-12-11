import assert from "node:assert/strict";
import { readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, test } from "vitest";
import { createCodexCollector } from "../src/main/collectors/codex/codex-collector.js";
import type { IngestStorePort } from "../src/main/collectors/engine/ingest-store-port.js";
import {
  CODEX_CHILD_UUID,
  CODEX_PARENT_UUID,
  codexRolloutPath,
  codexSubagentMeta,
  minimalCodexRollout,
  writeCodexCollectorRollout,
} from "./codex-rollout-fixture.js";
import {
  createFailingIngestStore,
  createMemoryIngestStore,
  type MemoryIngestStore,
} from "./ingest-store-test-utils.js";
import {
  cleanupTempDirs,
  makeTempDir,
} from "./normalized-session-test-utils.js";

const ABSENT_PARENT_UUID = "99999999-9999-4999-8999-999999999999";
const ABSENT_PARENT_ALT_UUID = "88888888-8888-4888-8888-888888888888";
const PINNED_MTIME = new Date("2026-06-24T12:00:00.000Z");
const LINKAGE_CACHE_VERSION = 1;

const ORIGINAL_TZ = process.env.TZ;

beforeAll(() => {
  process.env.TZ = "UTC";
});

afterAll(() => {
  if (ORIGINAL_TZ === undefined) {
    Reflect.deleteProperty(process.env, "TZ");
  } else {
    process.env.TZ = ORIGINAL_TZ;
  }
  return cleanupTempDirs();
});

function collectorOver(
  root: string,
  sources: string[],
  linkageStore?: IngestStorePort
) {
  return createCodexCollector({
    sessionsDir: root,
    archivedDir: path.join(root, "archive"),
    listSources: () => sources,
    ...(linkageStore ? { linkageStore } : {}),
  });
}

const PARENT_TOTALS = { input: 100, cached: 0, output: 10 };
const CHILD_TOTALS = { input: 50, cached: 0, output: 5 };
const CHILD_TIMESTAMP = "2026-06-24T10:01:00.000Z";

function writeParent(
  root: string,
  totals = PARENT_TOTALS,
  timestamp = "2026-06-24T10:00:00.000Z"
): string {
  return writeCodexCollectorRollout(
    root,
    CODEX_PARENT_UUID,
    minimalCodexRollout(CODEX_PARENT_UUID, timestamp, totals)
  );
}

function writeChild(
  root: string,
  lines: unknown[],
  prefix = "2026-06-24T10-01-00"
): string {
  return writeCodexCollectorRollout(root, CODEX_CHILD_UUID, lines, prefix);
}

function childLines(
  timestamp = CHILD_TIMESTAMP,
  totals = CHILD_TOTALS,
  parentThreadId = CODEX_PARENT_UUID
): unknown[] {
  return minimalCodexRollout(
    CODEX_CHILD_UUID,
    timestamp,
    totals,
    codexSubagentMeta(timestamp, CODEX_CHILD_UUID, parentThreadId, 1)
  );
}

function cacheEntry(
  sourcePath: string,
  linkage: Record<string, unknown>
): Record<string, unknown> {
  const stat = statSync(sourcePath);
  return {
    mtimeMs: stat.mtimeMs,
    size: stat.size,
    linkage: {
      parentThreadId: null,
      depth: null,
      agentNickname: null,
      agentRole: null,
      forkedFromId: null,
      sourcePath,
      ...linkage,
    },
  };
}

function staleCacheEntry(sourcePath: string): Record<string, unknown> {
  return {
    mtimeMs: 1,
    size: 1,
    linkage: {
      rolloutId: ABSENT_PARENT_UUID,
      parentThreadId: null,
      depth: null,
      agentNickname: null,
      agentRole: null,
      forkedFromId: null,
      sourcePath,
    },
  };
}

function seededLinkageStore(
  entries: Record<string, unknown>,
  version = LINKAGE_CACHE_VERSION
): MemoryIngestStore {
  return createMemoryIngestStore({ version, entries });
}

describe("Codex collector — descriptor surface", () => {
  test("resolves a rollout's session id from its source path", () => {
    const root = makeTempDir("codex-session-id-");
    const parentPath = writeParent(root);
    const collector = collectorOver(root, [parentPath]);

    assert.equal(collector.sessionIdForSource?.(parentPath), CODEX_PARENT_UUID);
  });

  test("reports no burst artifacts and no extra mtime when no rollouts exist", () => {
    const root = makeTempDir("codex-empty-sources-");
    const orphan = codexRolloutPath(root, CODEX_PARENT_UUID);
    const collector = collectorOver(root, []);

    assert.equal(collector.isBurstArtifactSource?.(orphan), false);
    assert.equal(collector.extraMtime?.(orphan), null);
  });
});

describe("Codex collector — persisted linkage cache", () => {
  test("trusts a structurally valid cache entry instead of re-reading the rollout", async () => {
    const root = makeTempDir("codex-cache-hit-");
    const parentPath = writeParent(root);
    const childPath = writeChild(root, childLines());
    const store = seededLinkageStore({
      [childPath]: cacheEntry(childPath, {
        rolloutId: CODEX_CHILD_UUID,
        parentThreadId: CODEX_PARENT_UUID,
        depth: 1,
        agentNickname: "from-the-cache",
      }),
    });
    const collector = collectorOver(root, [parentPath, childPath], store);

    const [parent] = await collector.parse(parentPath);

    assert.equal(parent.subagents?.length, 1);
    assert.equal(parent.subagents?.[0].name, "from-the-cache");
  });

  test("re-reads from disk when the cached stat no longer matches the file", async () => {
    const root = makeTempDir("codex-cache-stale-");
    const parentPath = writeParent(root);
    const childPath = writeChild(root, childLines());
    const entry = cacheEntry(childPath, {
      rolloutId: CODEX_CHILD_UUID,
      parentThreadId: CODEX_PARENT_UUID,
      depth: 1,
      agentNickname: "from-the-cache",
    });
    entry.size = (entry.size as number) + 1;
    const store = seededLinkageStore({ [childPath]: entry });
    const collector = collectorOver(root, [parentPath, childPath], store);

    const [parent] = await collector.parse(parentPath);

    assert.equal(
      parent.subagents?.[0].name,
      `child-${CODEX_CHILD_UUID.slice(0, 4)}`,
      "the on-disk nickname wins over the stat-mismatched cache entry"
    );
  });

  for (const [label, entryFor] of rejectedCacheEntryCases()) {
    test(`rebuilds the graph from disk when the cache entry ${label}`, async () => {
      const root = makeTempDir("codex-cache-reject-");
      const parentPath = writeParent(root);
      const childPath = writeChild(root, childLines());
      const store = seededLinkageStore({ [childPath]: entryFor(childPath) });
      const collector = collectorOver(root, [parentPath, childPath], store);

      const [parent] = await collector.parse(parentPath);

      assert.equal(parent.subagents?.length, 1);
      assert.equal(
        parent.subagents?.[0].name,
        `child-${CODEX_CHILD_UUID.slice(0, 4)}`
      );
    });
  }

  for (const version of [
    LINKAGE_CACHE_VERSION - 1,
    LINKAGE_CACHE_VERSION + 1,
  ]) {
    test(`ignores a cached snapshot at version ${version}`, async () => {
      const root = makeTempDir("codex-cache-version-");
      const parentPath = writeParent(root);
      const childPath = writeChild(root, childLines());
      const store = seededLinkageStore(
        {
          [childPath]: cacheEntry(childPath, {
            rolloutId: CODEX_CHILD_UUID,
            parentThreadId: CODEX_PARENT_UUID,
            depth: 1,
            agentNickname: "from-a-foreign-version",
          }),
        },
        version
      );
      const collector = collectorOver(root, [parentPath, childPath], store);

      const [parent] = await collector.parse(parentPath);

      assert.equal(
        parent.subagents?.[0].name,
        `child-${CODEX_CHILD_UUID.slice(0, 4)}`
      );
      assert.equal(store.peek()?.version, LINKAGE_CACHE_VERSION);
    });
  }

  test("ignores an absent cached snapshot rather than failing the scan", async () => {
    const root = makeTempDir("codex-cache-corrupt-");
    const parentPath = writeParent(root);
    const childPath = writeChild(root, childLines());
    const collector = collectorOver(
      root,
      [parentPath, childPath],
      createMemoryIngestStore(null)
    );

    const [parent] = await collector.parse(parentPath);

    assert.equal(parent.subagents?.length, 1);
    assert.equal(
      parent.subagents?.[0].name,
      `child-${CODEX_CHILD_UUID.slice(0, 4)}`
    );
  });

  test("prunes persisted entries whose source is gone, on the synchronous build", async () => {
    const root = makeTempDir("codex-cache-prune-sync-");
    const parentPath = writeParent(root);
    const childPath = writeChild(root, childLines());
    const stalePath = path.join(root, "2026", "06", "24", "rollout-gone.jsonl");
    const store = seededLinkageStore({
      [parentPath]: cacheEntry(parentPath, { rolloutId: CODEX_PARENT_UUID }),
      [childPath]: cacheEntry(childPath, {
        rolloutId: CODEX_CHILD_UUID,
        parentThreadId: CODEX_PARENT_UUID,
        depth: 1,
      }),
      [stalePath]: staleCacheEntry(stalePath),
    });
    const collector = collectorOver(root, [parentPath, childPath], store);

    await collector.parse(parentPath);

    assert.deepEqual(readCacheKeys(store), [parentPath, childPath].sort());
  });

  test("prunes persisted entries whose source is gone, on the cooperative build", async () => {
    const root = makeTempDir("codex-cache-prune-async-");
    const parentPath = writeParent(root);
    const stalePath = path.join(root, "2026", "06", "24", "rollout-gone.jsonl");
    const store = seededLinkageStore({
      [parentPath]: cacheEntry(parentPath, { rolloutId: CODEX_PARENT_UUID }),
      [stalePath]: staleCacheEntry(stalePath),
    });
    const collector = collectorOver(root, [parentPath], store);

    await collector.prepareSourceBatch?.([parentPath]);

    assert.deepEqual(readCacheKeys(store), [parentPath]);
  });

  test("keeps parsing when the linkage store refuses the write", async () => {
    const root = makeTempDir("codex-cache-unwritable-");
    const parentPath = writeParent(root);
    const childPath = writeChild(root, childLines());
    const store = createFailingIngestStore();
    const collector = collectorOver(root, [parentPath, childPath], store);

    const [parent] = await collector.parse(parentPath);

    assert.ok(store.attempts() > 0, "the write was attempted and refused");
    assert.equal(parent.subagents?.length, 1);
    assert.equal(parent.subagents?.[0].id, CODEX_CHILD_UUID);
  });

  test("tolerates a listed source that no longer exists on disk", async () => {
    const root = makeTempDir("codex-missing-source-");
    const parentPath = writeParent(root);
    const childPath = writeChild(root, childLines());
    const vanished = codexRolloutPath(
      root,
      ABSENT_PARENT_UUID,
      "2026-06-24T10-09-00"
    );
    const collector = collectorOver(root, [parentPath, childPath, vanished]);

    const [parent] = await collector.parse(parentPath);

    assert.equal(parent.subagents?.length, 1);
    assert.equal(parent.subagents?.[0].id, CODEX_CHILD_UUID);
  });
});

describe("Codex collector — graph lifecycle", () => {
  test("builds the rollout graph lazily for isBurstArtifactSource", () => {
    const root = makeTempDir("codex-lazy-burst-");
    const parentPath = writeParent(root);
    const childPath = writeChild(root, childLines());
    const collector = collectorOver(root, [parentPath, childPath]);

    assert.equal(collector.isBurstArtifactSource?.(childPath), true);
    assert.equal(collector.isBurstArtifactSource?.(parentPath), false);
    assert.deepEqual(
      collector.sourcePathsForWatchEvent?.(
        path.dirname(childPath),
        path.basename(childPath)
      ),
      [parentPath]
    );
  });

  test("extraMtime reports the newest descendant rollout's mtime", () => {
    const root = makeTempDir("codex-extra-mtime-");
    const parentPath = writeParent(root);
    const childPath = writeChild(root, childLines());
    const childMtime = new Date("2026-07-01T00:00:00.000Z");
    utimesSync(childPath, childMtime, childMtime);
    const collector = collectorOver(root, [parentPath, childPath]);

    assert.equal(collector.extraMtime?.(parentPath), childMtime.getTime());
  });

  test("extraMtime falls back to the workflow journal when a root has no descendants", () => {
    const root = makeTempDir("codex-extra-mtime-journal-");
    const parentPath = writeParent(root);
    const journalPath = path.join(
      path.dirname(parentPath),
      "workflow-run-1.jsonl"
    );
    writeFileSync(journalPath, "", "utf8");
    const journalMtime = new Date("2026-07-02T00:00:00.000Z");
    utimesSync(journalPath, journalMtime, journalMtime);
    const collector = collectorOver(root, [parentPath]);

    assert.equal(collector.extraMtime?.(parentPath), journalMtime.getTime());
  });

  test("extraMtime is null when there is neither a descendant nor a journal", () => {
    const root = makeTempDir("codex-extra-mtime-none-");
    const parentPath = writeParent(root);
    const collector = collectorOver(root, [parentPath]);

    assert.equal(collector.extraMtime?.(parentPath), null);
  });

  test("a second cooperative prepare with an unchanged stat key reuses the built graph", async () => {
    const root = makeTempDir("codex-prepare-key-");
    const parentPath = writeParent(root);
    const childPath = writeChild(root, childLines());
    utimesSync(childPath, PINNED_MTIME, PINNED_MTIME);
    const collector = collectorOver(root, [parentPath, childPath]);
    await collector.prepareSourceBatch?.([parentPath, childPath]);

    const original = readFileSync(childPath, "utf8");
    const rewritten = original.replaceAll(
      CODEX_PARENT_UUID,
      ABSENT_PARENT_ALT_UUID
    );
    assert.equal(
      rewritten.length,
      original.length,
      "fixture guard: the rewrite must be byte-length stable"
    );
    writeFileSync(childPath, rewritten, "utf8");
    utimesSync(childPath, PINNED_MTIME, PINNED_MTIME);

    await collector.prepareSourceBatch?.([parentPath, childPath]);
    const [parent] = await collector.parse(parentPath);

    assert.equal(
      parent.subagents?.length,
      1,
      "the cached graph still links the child; a rebuild would have orphaned it"
    );
    const cold = collectorOver(root, [parentPath, childPath]);
    const [coldParent] = await cold.parse(parentPath);
    assert.equal(coldParent.subagents?.length, 0);
  });
});

function readCacheKeys(store: MemoryIngestStore): string[] {
  return Object.keys(store.peek()?.entries ?? {}).sort();
}

function rejectedCacheEntryCases(): [string, (path: string) => unknown][] {
  const bad = (
    overrides: Record<string, unknown>,
    entry: Record<string, unknown> = {}
  ) => {
    return (sourcePath: string) => ({
      ...cacheEntry(sourcePath, { rolloutId: CODEX_CHILD_UUID, ...overrides }),
      ...entry,
    });
  };
  return [
    ["is not an object", () => "definitely-not-an-entry"],
    ["has a non-numeric mtimeMs", bad({}, { mtimeMs: "recently" })],
    ["has a non-numeric size", bad({}, { size: null })],
    ["carries an empty rolloutId", bad({ rolloutId: "" })],
    ["carries a non-string rolloutId", bad({ rolloutId: 42 })],
    ["carries a non-string parentThreadId", bad({ parentThreadId: 7 })],
    [
      "carries a non-numeric depth",
      bad({ parentThreadId: CODEX_PARENT_UUID, depth: "one" }),
    ],
  ];
}
