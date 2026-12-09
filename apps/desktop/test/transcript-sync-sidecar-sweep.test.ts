import assert from "node:assert/strict";
import { test } from "vitest";
import {
  deferred,
  fakeScheduler,
  fakeStore,
  fingerprint,
  flush,
  makeService,
} from "./helpers/transcript-sync-fixtures.js";

test("ISS-4390: SubagentStop enqueues a sidecar that has new bytes", async () => {
  let observeCount = 0;
  const both = deferred();
  const store = fakeStore([], () => {
    observeCount += 1;
    if (observeCount === 2) {
      both.resolve();
    }
  });
  const sched = fakeScheduler();
  const { service } = makeService({
    store,
    scheduler: sched.scheduler,
    statFile: () => Promise.resolve({ size: 500, mtimeMs: 1 }),
    listSubagentRefs: () =>
      Promise.resolve([
        {
          fileKey: "subagent:agent-abc",
          sourcePath: "/p/proj/sess-1/subagents/agent-abc.jsonl",
        },
      ]),
  });

  service.enqueueClaudeHook({
    hookType: "SubagentStop",
    sessionId: "sess-1",
    transcriptPath: "/p/proj/sess-1.jsonl",
  });
  await both.promise;

  const sidecar = store.observed.find(
    (o) => o.fileKey === "subagent:agent-abc"
  );
  assert.ok(sidecar, "the finished sidecar must be enqueued");
  assert.equal(
    sidecar.sourcePath,
    "/p/proj/sess-1/subagents/agent-abc.jsonl",
    "the SIDECAR's bytes are archived, not the parent's"
  );
});

test("ISS-4390: an unreadable sidecar does not abort the sweep for later ones", async () => {
  const observed = deferred();
  const store = fakeStore([], (input) => {
    if (input.fileKey === "subagent:agent-good") {
      observed.resolve();
    }
  });
  const sched = fakeScheduler();
  const { service } = makeService({
    store,
    scheduler: sched.scheduler,
    statFile: (p) =>
      p.includes("agent-bad")
        ? Promise.reject(new Error("EIO on sidecar"))
        : Promise.resolve({ size: 42, mtimeMs: 7 }),
    listSubagentRefs: () =>
      Promise.resolve([
        {
          fileKey: "subagent:agent-bad",
          sourcePath: "/p/proj/sess-1/subagents/agent-bad.jsonl",
        },
        {
          fileKey: "subagent:agent-good",
          sourcePath: "/p/proj/sess-1/subagents/agent-good.jsonl",
        },
      ]),
  });

  service.enqueueClaudeHook({
    hookType: "SubagentStop",
    sessionId: "sess-1",
    transcriptPath: "/p/proj/sess-1.jsonl",
  });
  await observed.promise;

  assert.ok(
    store.observed.some((o) => o.fileKey === "subagent:agent-good"),
    "a later sidecar still queues after an earlier one fails"
  );
});

test("ISS-4390: the sidecar sweep rejects a mismatched session/path pair", async () => {
  let listCalls = 0;
  const store = fakeStore();
  const sched = fakeScheduler();
  const { service } = makeService({
    store,
    scheduler: sched.scheduler,
    listSubagentRefs: () => {
      listCalls += 1;
      return Promise.resolve([]);
    },
  });

  service.enqueueClaudeHook({
    hookType: "SubagentStop",
    sessionId: "attacker-chosen-session",
    transcriptPath: "/p/proj/sess-1.jsonl",
  });
  await flush();

  assert.equal(listCalls, 0, "a mismatched pair must not enumerate sidecars");
  assert.equal(
    store.observed.filter((o) => o.fileKey.startsWith("subagent:")).length,
    0
  );
});

test("ISS-4390: SubagentStop skips a sidecar already fully uploaded", async () => {
  const mainObserved = deferred();
  const store = fakeStore([], (input) => {
    if (input.fileKey === "main") {
      mainObserved.resolve();
    }
  });
  store.rows.set(
    "sess-1/subagent:agent-abc",
    fingerprint({
      externalSessionId: "sess-1",
      fileKey: "subagent:agent-abc",
      lastSize: 500,
      lastMtimeMs: 1,
      syncedByteOffset: 320,
    })
  );
  const sched = fakeScheduler();
  const { service } = makeService({
    store,
    scheduler: sched.scheduler,
    statFile: () => Promise.resolve({ size: 500, mtimeMs: 1 }),
    listSubagentRefs: () =>
      Promise.resolve([
        {
          fileKey: "subagent:agent-abc",
          sourcePath: "/p/proj/sess-1/subagents/agent-abc.jsonl",
        },
      ]),
  });

  service.enqueueClaudeHook({
    hookType: "SubagentStop",
    sessionId: "sess-1",
    transcriptPath: "/p/proj/sess-1.jsonl",
  });
  await mainObserved.promise;
  await flush();

  assert.equal(
    store.observed.filter((o) => o.fileKey === "subagent:agent-abc").length,
    0,
    "a fully-uploaded sidecar must not be re-enqueued"
  );
});

test("ISS-4390: SubagentStop enqueues a sidecar that has grown past its cursor", async () => {
  let observeCount = 0;
  const both = deferred();
  const store = fakeStore([], () => {
    observeCount += 1;
    if (observeCount === 2) {
      both.resolve();
    }
  });
  store.rows.set(
    "sess-1/subagent:agent-abc",
    fingerprint({
      externalSessionId: "sess-1",
      fileKey: "subagent:agent-abc",
      lastSize: 100,
      lastMtimeMs: 1,
      syncedByteOffset: 100,
    })
  );
  const sched = fakeScheduler();
  const { service } = makeService({
    store,
    scheduler: sched.scheduler,
    statFile: () => Promise.resolve({ size: 900, mtimeMs: 1 }),
    listSubagentRefs: () =>
      Promise.resolve([
        {
          fileKey: "subagent:agent-abc",
          sourcePath: "/p/proj/sess-1/subagents/agent-abc.jsonl",
        },
      ]),
  });

  service.enqueueClaudeHook({
    hookType: "SubagentStop",
    sessionId: "sess-1",
    transcriptPath: "/p/proj/sess-1.jsonl",
  });
  await both.promise;

  assert.ok(
    store.observed.some((o) => o.fileKey === "subagent:agent-abc"),
    "new bytes past the cursor must re-enqueue"
  );
});

test("ISS-4390: a redacted cursor larger than the raw file does not suppress the enqueue", async () => {
  const observed = deferred();
  const store = fakeStore([], (input) => {
    if (input.fileKey === "subagent:agent-abc") {
      observed.resolve();
    }
  });
  store.rows.set(
    "sess-1/subagent:agent-abc",
    fingerprint({
      externalSessionId: "sess-1",
      fileKey: "subagent:agent-abc",
      lastSize: 400,
      lastMtimeMs: 1,
      syncedByteOffset: 9000,
    })
  );
  const sched = fakeScheduler();
  const { service } = makeService({
    store,
    scheduler: sched.scheduler,
    statFile: () => Promise.resolve({ size: 500, mtimeMs: 2 }),
    listSubagentRefs: () =>
      Promise.resolve([
        {
          fileKey: "subagent:agent-abc",
          sourcePath: "/p/proj/sess-1/subagents/agent-abc.jsonl",
        },
      ]),
  });

  service.enqueueClaudeHook({
    hookType: "SubagentStop",
    sessionId: "sess-1",
    transcriptPath: "/p/proj/sess-1.jsonl",
  });
  await observed.promise;

  assert.ok(
    store.observed.some((o) => o.fileKey === "subagent:agent-abc"),
    "raw bytes grew, so the sidecar must queue regardless of the redacted cursor"
  );
});

test("ISS-4390: the hook sidecar sweep honors the consent tier", async () => {
  const store = fakeStore();
  const sched = fakeScheduler();
  const { service } = makeService({
    store,
    scheduler: sched.scheduler,
    tierAllowed: false,
    listSubagentRefs: () =>
      Promise.resolve([
        {
          fileKey: "subagent:agent-abc",
          sourcePath: "/p/proj/sess-1/subagents/agent-abc.jsonl",
        },
      ]),
  });

  service.enqueueClaudeHook({
    hookType: "SubagentStop",
    sessionId: "sess-1",
    transcriptPath: "/p/proj/sess-1.jsonl",
  });
  await flush();

  assert.equal(store.observed.length, 0);
});

test("ISS-4390: a failing sidecar enumeration does not break the main flush", async () => {
  const mainObserved = deferred();
  const logged: string[] = [];
  const store = fakeStore([], (input) => {
    if (input.fileKey === "main") {
      mainObserved.resolve();
    }
  });
  const sched = fakeScheduler();
  const { service } = makeService({
    store,
    scheduler: sched.scheduler,
    log: (message) => logged.push(message),
    listSubagentRefs: () => Promise.reject(new Error("subagents unreadable")),
  });

  service.enqueueClaudeHook({
    hookType: "SubagentStop",
    sessionId: "sess-1",
    transcriptPath: "/p/proj/sess-1.jsonl",
  });
  await mainObserved.promise;
  await flush();

  assert.equal(
    store.observed.filter((o) => o.fileKey === "main").length,
    1,
    "the main transcript still flushes"
  );
  assert.ok(logged.some((m) => m.includes("subagents unreadable")));
});

test("ISS-4390: Stop does not sweep sidecars — only SubagentStop does", async () => {
  let listCalls = 0;
  const mainObserved = deferred();
  const store = fakeStore([], (input) => {
    if (input.fileKey === "main") {
      mainObserved.resolve();
    }
  });
  const sched = fakeScheduler();
  const { service } = makeService({
    store,
    scheduler: sched.scheduler,
    listSubagentRefs: () => {
      listCalls += 1;
      return Promise.resolve([]);
    },
  });

  for (const hookType of ["Stop", "SessionEnd"]) {
    service.enqueueClaudeHook({
      hookType,
      sessionId: "sess-1",
      transcriptPath: "/p/proj/sess-1.jsonl",
    });
  }
  await mainObserved.promise;
  await flush();

  assert.equal(listCalls, 0, "per-turn hooks must not enumerate sidecars");
});
