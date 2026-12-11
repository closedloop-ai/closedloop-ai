import assert from "node:assert/strict";
import { test } from "vitest";
import {
  fakeScheduler,
  fakeStore,
  flush,
  makeService,
} from "./helpers/transcript-sync-fixtures.js";

test("a terminal Claude hook enqueues the transcript immediately (live)", async () => {
  const store = fakeStore();
  const { service } = makeService({ store });

  service.enqueueClaudeHook({
    hookType: "Stop",
    sessionId: "sess-9",
    transcriptPath: "/p/sess-9.jsonl",
  });
  await flush();

  assert.equal(store.observed.length, 1);
  assert.equal(store.observed[0].externalSessionId, "sess-9");
  assert.equal(store.observed[0].syncClass, "live");
});

test("a hook whose path fails the trust guard is never enqueued", async () => {
  const store = fakeStore();
  const { service } = makeService({ store, trustPath: () => null });

  service.enqueueClaudeHook({
    hookType: "Stop",
    sessionId: "sess-9",
    transcriptPath: "/etc/shadow.jsonl",
  });
  await flush();

  assert.equal(store.observed.length, 0);
});

test("enqueues the guard-resolved real path, not the original hook path", async () => {
  const store = fakeStore();
  const { service } = makeService({
    store,
    trustPath: () => "/real/projects/p/session.jsonl",
  });

  service.enqueueClaudeHook({
    hookType: "Stop",
    sessionId: "sess-9",
    transcriptPath: "/p/some-project/alias.jsonl",
  });
  await flush();

  assert.equal(store.observed.length, 1);
  assert.equal(store.observed[0].sourcePath, "/real/projects/p/session.jsonl");
});

test("an activity hook debounces: no enqueue until the timer fires", async () => {
  const store = fakeStore();
  const sched = fakeScheduler();
  const { service } = makeService({ store, scheduler: sched.scheduler });

  service.enqueueClaudeHook({
    hookType: "PostToolUse",
    sessionId: "sess-9",
    transcriptPath: "/p/sess-9.jsonl",
  });
  assert.equal(store.observed.length, 0);
  assert.equal(sched.timeouts.length, 1);

  sched.timeouts[0]();
  await flush();
  assert.equal(store.observed.length, 1);
  assert.equal(store.observed[0].syncClass, "live");
});

test("an activity hook for a not-yet-created transcript re-resolves when the timer fires (FEA-3464)", async () => {
  const store = fakeStore();
  const sched = fakeScheduler();
  const logs: string[] = [];
  let flushedToDisk = false;
  const { service } = makeService({
    store,
    scheduler: sched.scheduler,
    log: (message) => logs.push(message),
    trustPath: () => (flushedToDisk ? "/real/p/sess-9.jsonl" : null),
    isPendingPath: () => !flushedToDisk,
  });

  service.enqueueClaudeHook({
    hookType: "UserPromptSubmit",
    sessionId: "sess-9",
    transcriptPath: "/p/some-project/sess-9.jsonl",
  });
  assert.equal(sched.timeouts.length, 1);
  assert.equal(store.observed.length, 0);
  assert.equal(logs.length, 0);

  flushedToDisk = true;
  sched.timeouts[0]();
  await flush();

  assert.equal(store.observed.length, 1);
  assert.equal(store.observed[0].sourcePath, "/real/p/sess-9.jsonl");
  assert.equal(store.observed[0].syncClass, "live");
  assert.equal(logs.length, 0);
});

test("a terminal hook for a benign not-yet-created transcript is skipped silently, not logged (FEA-3464)", async () => {
  const store = fakeStore();
  const logs: string[] = [];
  const { service } = makeService({
    store,
    log: (message) => logs.push(message),
    trustPath: () => null,
    isPendingPath: () => true,
  });

  service.enqueueClaudeHook({
    hookType: "SessionEnd",
    sessionId: "sess-9",
    transcriptPath: "/p/some-project/sess-9.jsonl",
  });
  await flush();

  assert.equal(store.observed.length, 0);
  assert.equal(logs.length, 0);
});

test("a pending terminal hook preserves an armed activity retry timer (FEA-3464)", async () => {
  const store = fakeStore();
  const sched = fakeScheduler();
  const logs: string[] = [];
  let flushedToDisk = false;
  const { service } = makeService({
    store,
    scheduler: sched.scheduler,
    log: (message) => logs.push(message),
    trustPath: () => (flushedToDisk ? "/real/p/sess-9.jsonl" : null),
    isPendingPath: () => !flushedToDisk,
  });

  service.enqueueClaudeHook({
    hookType: "UserPromptSubmit",
    sessionId: "sess-9",
    transcriptPath: "/p/some-project/sess-9.jsonl",
  });
  assert.equal(sched.timeouts.length, 1);

  service.enqueueClaudeHook({
    hookType: "SessionEnd",
    sessionId: "sess-9",
    transcriptPath: "/p/some-project/sess-9.jsonl",
  });
  await flush();
  assert.equal(store.observed.length, 0);
  assert.equal(logs.length, 0);

  service.enqueueClaudeHook({
    hookType: "UserPromptSubmit",
    sessionId: "sess-9",
    transcriptPath: "/p/some-project/sess-9.jsonl",
  });
  assert.equal(sched.timeouts.length, 1);

  flushedToDisk = true;
  sched.timeouts[0]();
  await flush();

  assert.equal(store.observed.length, 1);
  assert.equal(store.observed[0].sourcePath, "/real/p/sess-9.jsonl");
});

test("a genuinely out-of-root hook path is still rejected AND logged (FEA-3464 security)", async () => {
  const store = fakeStore();
  const logs: string[] = [];
  const { service } = makeService({
    store,
    log: (message) => logs.push(message),
    trustPath: () => null,
    isPendingPath: () => false,
  });

  service.enqueueClaudeHook({
    hookType: "SessionEnd",
    sessionId: "sess-9",
    transcriptPath: "/etc/shadow.jsonl",
  });
  await flush();

  assert.equal(store.observed.length, 0);
  assert.equal(logs.length, 1);
  assert.ok(logs[0].includes("rejected untrusted path"));
});
