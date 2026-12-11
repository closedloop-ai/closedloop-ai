import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import {
  createLocalTranscriptResolverDeps,
  createMemoizedDiscover,
  type FingerprintLookup,
  type LocalTranscriptPathResolverDeps,
  listLocalTranscriptFileKeys,
  resolveLocalTranscriptPath,
} from "../src/main/transcript-sync/local-transcript-path-resolver.js";
import { opencodeMaterializedRoot } from "../src/main/transcript-sync/opencode-materializer.js";
import type { TranscriptFileRef } from "../src/main/transcript-sync/transcript-sync-types.js";
import { deferred } from "./deferred.js";

const SESSION_ID = "sess-abc";
const STORE_PATH = "/home/me/.claude/projects/p/sess-abc.jsonl";
const DISCOVERY_PATH = "/home/me/.claude/projects/p/sess-abc-discovered.jsonl";

function ref(overrides: Partial<TranscriptFileRef> = {}): TranscriptFileRef {
  return {
    externalSessionId: SESSION_ID,
    fileKey: "main",
    sourceHarness: "claude",
    sourcePath: DISCOVERY_PATH,
    ...overrides,
  };
}

function storeReturning(sourcePath: string | null): {
  getStore: () => FingerprintLookup;
} {
  return {
    getStore: () => ({
      get: () => Promise.resolve(sourcePath === null ? null : { sourcePath }),
    }),
  };
}

test("uses the sync store when it has the fingerprint (fast path, no discovery)", async () => {
  let discovered = false;
  const result = await resolveLocalTranscriptPath(
    {
      ...storeReturning(STORE_PATH),
      discover: () => {
        discovered = true;
        return Promise.resolve([]);
      },
    },
    SESSION_ID,
    "main"
  );
  assert.equal(result, STORE_PATH);
  assert.equal(discovered, false);
});

test("falls back to discovery when the store is null (sync flag OFF)", async () => {
  const result = await resolveLocalTranscriptPath(
    {
      getStore: () => null,
      discover: () => Promise.resolve([ref()]),
    },
    SESSION_ID,
    "main"
  );
  assert.equal(result, DISCOVERY_PATH);
});

test("falls back to discovery when the store has no row yet (not-yet-synced session)", async () => {
  const result = await resolveLocalTranscriptPath(
    {
      ...storeReturning(null),
      discover: () => Promise.resolve([ref()]),
    },
    SESSION_ID,
    "main"
  );
  assert.equal(result, DISCOVERY_PATH);
});

test("falls back to discovery when the store lookup throws", async () => {
  const result = await resolveLocalTranscriptPath(
    {
      getStore: () => ({
        get: () => Promise.reject(new Error("db host down")),
      }),
      discover: () => Promise.resolve([ref()]),
    },
    SESSION_ID,
    "main"
  );
  assert.equal(result, DISCOVERY_PATH);
});

test("matches discovery on BOTH externalSessionId and fileKey", async () => {
  const result = await resolveLocalTranscriptPath(
    {
      getStore: () => null,
      discover: () =>
        Promise.resolve([
          ref({ fileKey: "subagent:x", sourcePath: "/wrong/subagent.jsonl" }),
          ref({
            externalSessionId: "other",
            sourcePath: "/wrong/other.jsonl",
          }),
          ref({ sourcePath: DISCOVERY_PATH }),
        ]),
    },
    SESSION_ID,
    "main"
  );
  assert.equal(result, DISCOVERY_PATH);
});

test("returns null when neither the store nor discovery has the file", async () => {
  const result = await resolveLocalTranscriptPath(
    {
      ...storeReturning(null),
      discover: () => Promise.resolve([ref({ externalSessionId: "other" })]),
    },
    SESSION_ID,
    "main"
  );
  assert.equal(result, null);
});

test("returns null (never throws) when discovery itself fails", async () => {
  const result = await resolveLocalTranscriptPath(
    {
      getStore: () => null,
      discover: () => Promise.reject(new Error("collector enumeration failed")),
    },
    SESSION_ID,
    "main"
  );
  assert.equal(result, null);
});

test("createLocalTranscriptResolverDeps forwards the getStore thunk and wires a discover fn", () => {
  const getStore = () => null;
  const deps = createLocalTranscriptResolverDeps(getStore);
  assert.equal(deps.getStore, getStore);
  assert.equal(typeof deps.discover, "function");
});

test("createLocalTranscriptResolverDeps discover() enumerates a materialized OpenCode projection under stateDir (FEA-3932)", async () => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-resolve-"));
  const externalSessionId = "opencode-xyz";
  const dir = path.join(opencodeMaterializedRoot(stateDir), externalSessionId);
  fs.mkdirSync(dir, { recursive: true });
  const projection = path.join(dir, "main.jsonl");
  fs.writeFileSync(projection, '{"t":"session"}\n');
  try {
    const deps = createLocalTranscriptResolverDeps(() => null, stateDir);
    const refs = await deps.discover();
    const match = refs.find(
      (r) => r.externalSessionId === externalSessionId && r.fileKey === "main"
    );
    assert.equal(match?.sourcePath, projection);
    assert.equal(match?.sourceHarness, "opencode");
  } finally {
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
});

test("enumerates every file key for the session, main first", async () => {
  const keys = await listLocalTranscriptFileKeys(
    {
      getStore: () => null,
      discover: () =>
        Promise.resolve([
          ref({ fileKey: "subagent:agent-10" }),
          ref({ fileKey: "subagent:agent-2" }),
          ref({ fileKey: "main" }),
          ref({ externalSessionId: "other-session", fileKey: "main" }),
        ]),
    },
    SESSION_ID
  );
  assert.deepEqual(keys, ["main", "subagent:agent-2", "subagent:agent-10"]);
});

test("falls back to the store-first main probe when discovery finds nothing", async () => {
  const keys = await listLocalTranscriptFileKeys(
    {
      ...storeReturning(STORE_PATH),
      discover: () => Promise.resolve([]),
    },
    SESSION_ID
  );
  assert.deepEqual(keys, ["main"]);
});

test("reports no file keys when neither the store nor discovery can answer", async () => {
  const keys = await listLocalTranscriptFileKeys(
    {
      getStore: () => null,
      discover: () => Promise.reject(new Error("collector roots unreadable")),
    },
    SESSION_ID
  );
  assert.deepEqual(keys, []);
});

test("enumeration does not sweep a second time when discovery has no main", async () => {
  let sweeps = 0;
  const keys = await listLocalTranscriptFileKeys(
    {
      ...storeReturning(null),
      discover: () => {
        sweeps += 1;
        return Promise.resolve([ref({ fileKey: "subagent:agent-1" })]);
      },
    },
    SESSION_ID
  );
  assert.deepEqual(keys, ["subagent:agent-1"]);
  assert.equal(sweeps, 1);
});

test("memoized discover reuses one sweep inside the TTL and refreshes after it", async () => {
  let sweeps = 0;
  let clock = 1000;
  const discover = createMemoizedDiscover(
    () => {
      sweeps += 1;
      return Promise.resolve([ref()]);
    },
    { ttlMs: 30_000, now: () => clock }
  );

  await discover();
  await discover();
  assert.equal(sweeps, 1);

  clock += 30_000;
  await discover();
  assert.equal(sweeps, 2);
});

test("memoized discover collapses concurrent callers onto one in-flight sweep", async () => {
  let sweeps = 0;
  const gate = deferred();
  const discover = createMemoizedDiscover(() => {
    sweeps += 1;
    return gate.promise.then(() => [ref()]);
  });

  const both = Promise.all([discover(), discover()]);
  gate.resolve();
  await both;
  assert.equal(sweeps, 1);
});

test("memoized discover does not cache a failed sweep", async () => {
  let sweeps = 0;
  const discover = createMemoizedDiscover(() => {
    sweeps += 1;
    return sweeps === 1
      ? Promise.reject(new Error("collector roots unreadable"))
      : Promise.resolve([ref()]);
  });

  await assert.rejects(() => discover());
  assert.deepEqual([...(await discover())], [ref()]);
  assert.equal(sweeps, 2);
});

const SIDECHAIN_COUNT = 122;
const OTHER_SESSION_ID = "some-other-session";

function largeCorpusRefs(): TranscriptFileRef[] {
  const refs: TranscriptFileRef[] = [ref()];
  for (let index = 1; index <= SIDECHAIN_COUNT; index++) {
    refs.push(
      ref({ fileKey: `subagent:agent-${index}` }),
      ref({
        externalSessionId: OTHER_SESSION_ID,
        fileKey: `subagent:other-${index}`,
      })
    );
  }
  return refs;
}

function discovering(
  refs: readonly TranscriptFileRef[]
): LocalTranscriptPathResolverDeps {
  return { getStore: () => null, discover: () => Promise.resolve([...refs]) };
}

test("enumerates every local sidechain a session owns, however large (ISS-5762)", async () => {
  const fileKeys = await listLocalTranscriptFileKeys(
    discovering(largeCorpusRefs()),
    SESSION_ID
  );

  assert.equal(fileKeys.length, SIDECHAIN_COUNT + 1);
  assert.equal(
    fileKeys.filter((fileKey) => fileKey.startsWith("subagent:")).length,
    SIDECHAIN_COUNT
  );
  assert.ok(fileKeys.includes("main"));
  assert.ok(fileKeys.includes("subagent:agent-1"));
  assert.ok(fileKeys.includes(`subagent:agent-${SIDECHAIN_COUNT}`));
});

test("counts only the requested session, however large the corpus (ISS-5762)", async () => {
  const fileKeys = await listLocalTranscriptFileKeys(
    discovering(largeCorpusRefs()),
    SESSION_ID
  );

  assert.equal(
    fileKeys.filter((fileKey) => fileKey.startsWith("subagent:other-")).length,
    0
  );
});
