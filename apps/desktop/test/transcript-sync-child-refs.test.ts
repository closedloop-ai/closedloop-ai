import assert from "node:assert/strict";
import { test } from "vitest";
import {
  deferred,
  fakeScheduler,
  fakeStore,
  flush,
  makeService,
} from "./helpers/transcript-sync-fixtures.js";

const fakeChildKey = (
  _harness: string,
  _mapped: string,
  changedPath: string
): Promise<string> =>
  Promise.resolve(`subagent:${changedPath.split("/").pop()}`);

test("ISS-4390: a changed Codex child rollout enqueues under its own subagent ref", async () => {
  const observed = deferred();
  const store = fakeStore([], () => observed.resolve());
  const sched = fakeScheduler();
  const { service } = makeService({
    store,
    scheduler: sched.scheduler,
    resolveLiveRef: fakeChildKey,
  });

  service.enqueueActivity({
    harness: "codex",
    externalSessionId: "rollout-root",
    sourcePath: "/c/sessions/rollout-root.jsonl",
    changedPaths: ["/c/sessions/rollout-child.jsonl"],
  });
  sched.timeouts[0]();
  await observed.promise;

  assert.equal(store.observed.length, 1);
  assert.equal(store.observed[0].externalSessionId, "rollout-root");
  assert.equal(store.observed[0].fileKey, "subagent:rollout-child.jsonl");
  assert.equal(
    store.observed[0].sourcePath,
    "/c/sessions/rollout-child.jsonl",
    "the CHILD's bytes are archived, not the root's"
  );
});

test("ISS-4390: a changed Claude sidecar enqueues under its own subagent ref", async () => {
  const observed = deferred();
  const store = fakeStore([], () => observed.resolve());
  const sched = fakeScheduler();
  const { service } = makeService({
    store,
    scheduler: sched.scheduler,
    resolveLiveRef: fakeChildKey,
  });

  service.enqueueActivity({
    harness: "claude",
    externalSessionId: "sess-1",
    sourcePath: "/p/proj/sess-1.jsonl",
    changedPaths: ["/p/proj/sess-1/subagents/agent-abc.jsonl"],
  });
  sched.timeouts[0]();
  await observed.promise;

  assert.equal(store.observed.length, 1);
  assert.equal(store.observed[0].externalSessionId, "sess-1");
  assert.equal(store.observed[0].fileKey, "subagent:agent-abc.jsonl");
});

test("ISS-4390: a child-only change does not enqueue the unchanged root main", async () => {
  const observed = deferred();
  const store = fakeStore([], () => observed.resolve());
  const sched = fakeScheduler();
  const { service } = makeService({
    store,
    scheduler: sched.scheduler,
    resolveLiveRef: fakeChildKey,
  });

  service.enqueueActivity({
    harness: "codex",
    externalSessionId: "rollout-root",
    sourcePath: "/c/sessions/rollout-root.jsonl",
    changedPaths: ["/c/sessions/rollout-child.jsonl"],
  });
  assert.equal(sched.timeouts.length, 1, "one arm for the one changed file");
  sched.timeouts[0]();
  await observed.promise;

  assert.equal(
    store.observed.filter((o) => o.fileKey === "main").length,
    0,
    "the untouched root must not be re-enqueued"
  );
});

test("ISS-4390: main and a child changing together arm two independent timers", async () => {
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
    resolveLiveRef: fakeChildKey,
  });

  service.enqueueActivity({
    harness: "claude",
    externalSessionId: "sess-1",
    sourcePath: "/p/proj/sess-1.jsonl",
    changedPaths: [
      "/p/proj/sess-1.jsonl",
      "/p/proj/sess-1/subagents/agent-abc.jsonl",
    ],
  });

  assert.equal(sched.timeouts.length, 2);
  for (const fire of sched.timeouts) {
    fire();
  }
  await both.promise;

  const keys = store.observed.map((o) => o.fileKey).sort();
  assert.deepEqual(keys, ["main", "subagent:agent-abc.jsonl"]);
});

test("ISS-4390: activity with no changed paths keeps the legacy main-only behavior", async () => {
  const observed = deferred();
  const store = fakeStore([], () => observed.resolve());
  const sched = fakeScheduler();
  const { service } = makeService({
    store,
    scheduler: sched.scheduler,
    resolveLiveRef: fakeChildKey,
  });

  service.enqueueActivity({
    harness: "codex",
    externalSessionId: "rollout-9",
    sourcePath: "/c/sessions/rollout-9.jsonl",
  });
  sched.timeouts[0]();
  await observed.promise;

  assert.equal(store.observed.length, 1);
  assert.equal(store.observed[0].fileKey, "main");
});

test("ISS-4390: an unwired child resolver leaves the child to the sweep", async () => {
  const store = fakeStore();
  const sched = fakeScheduler();
  const { service } = makeService({ store, scheduler: sched.scheduler });

  service.enqueueActivity({
    harness: "codex",
    externalSessionId: "rollout-root",
    sourcePath: "/c/sessions/rollout-root.jsonl",
    changedPaths: ["/c/sessions/rollout-child.jsonl"],
  });
  sched.timeouts[0]();
  await flush();

  assert.equal(store.observed.length, 0);
});

test("ISS-4390: a throwing child resolver is logged and does not reject the drain", async () => {
  const logged: string[] = [];
  const store = fakeStore();
  const sched = fakeScheduler();
  const { service } = makeService({
    store,
    scheduler: sched.scheduler,
    log: (message) => logged.push(message),
    resolveLiveRef: () => Promise.reject(new Error("unreadable rollout")),
  });

  service.enqueueActivity({
    harness: "codex",
    externalSessionId: "rollout-root",
    sourcePath: "/c/sessions/rollout-root.jsonl",
    changedPaths: ["/c/sessions/rollout-child.jsonl"],
  });
  sched.timeouts[0]();
  await flush();

  assert.equal(store.observed.length, 0);
  assert.ok(
    logged.some((m) => m.includes("unreadable rollout")),
    "the resolve failure is surfaced, not swallowed silently"
  );
});

test("ISS-4390: a null child key drops the enqueue instead of filing under main", async () => {
  const logged: string[] = [];
  const store = fakeStore();
  const sched = fakeScheduler();
  const { service } = makeService({
    store,
    scheduler: sched.scheduler,
    log: (message) => logged.push(message),
    resolveLiveRef: () => Promise.resolve(null),
  });

  service.enqueueActivity({
    harness: "claude",
    externalSessionId: "sess-1",
    sourcePath: "/p/proj/sess-1.jsonl",
    changedPaths: ["/elsewhere/agent-abc.jsonl"],
  });
  sched.timeouts[0]();
  await flush();

  assert.equal(
    store.observed.length,
    0,
    "an unresolvable child must not be archived under ANY key"
  );
  assert.ok(logged.some((m) => m.includes("unresolved")));
});

test("ISS-4390: hook and watcher child enqueues share one debounce key", () => {
  const store = fakeStore();
  const sched = fakeScheduler();
  const { service } = makeService({
    store,
    scheduler: sched.scheduler,
    resolveLiveRef: fakeChildKey,
  });

  const changedPaths = ["/p/proj/sess-1/subagents/agent-abc.jsonl"];
  service.enqueueActivity({
    harness: "claude",
    externalSessionId: "sess-1",
    sourcePath: "/p/proj/sess-1.jsonl",
    changedPaths,
  });
  service.enqueueActivity({
    harness: "claude",
    externalSessionId: "sess-1",
    sourcePath: "/p/proj/sess-1.jsonl",
    changedPaths,
  });

  assert.equal(sched.timeouts.length, 1, "one timer for the one sidecar");
});

test("ISS-4390: a terminal main hook does not tear down a child's armed timer", async () => {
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
    resolveLiveRef: fakeChildKey,
  });

  service.enqueueActivity({
    harness: "claude",
    externalSessionId: "sess-1",
    sourcePath: "/p/proj/sess-1.jsonl",
    changedPaths: ["/p/proj/sess-1/subagents/agent-abc.jsonl"],
  });
  assert.equal(sched.timeouts.length, 1);

  service.enqueueClaudeHook({
    hookType: "Stop",
    sessionId: "sess-1",
    transcriptPath: "/p/proj/sess-1.jsonl",
  });
  sched.timeouts[0]();
  await both.promise;

  const keys = store.observed.map((o) => o.fileKey).sort();
  assert.deepEqual(keys, ["main", "subagent:agent-abc.jsonl"]);
});
