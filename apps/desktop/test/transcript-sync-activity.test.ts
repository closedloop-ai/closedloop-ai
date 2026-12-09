import assert from "node:assert/strict";
import { test } from "vitest";
import {
  fakeScheduler,
  fakeStore,
  flush,
  makeService,
} from "./helpers/transcript-sync-fixtures.js";

test("FEA-3640: watcher activity debounces then enqueues a Codex transcript live", async () => {
  const store = fakeStore();
  const sched = fakeScheduler();
  const { service } = makeService({ store, scheduler: sched.scheduler });

  service.enqueueActivity({
    harness: "codex",
    externalSessionId: "rollout-9",
    sourcePath: "/c/sessions/2026/07/27/rollout-9.jsonl",
  });
  assert.equal(store.observed.length, 0);
  assert.equal(sched.timeouts.length, 1);

  sched.timeouts[0]();
  await flush();

  assert.equal(store.observed.length, 1);
  assert.equal(store.observed[0].externalSessionId, "rollout-9");
  assert.equal(store.observed[0].fileKey, "main");
  assert.equal(store.observed[0].sourceHarness, "codex");
  assert.equal(store.observed[0].syncClass, "live");
});

test("FEA-3640: watcher activity is max-wait — repeat activity does not re-arm or starve the flush", async () => {
  const store = fakeStore();
  const sched = fakeScheduler();
  const { service } = makeService({ store, scheduler: sched.scheduler });

  for (let i = 0; i < 5; i++) {
    service.enqueueActivity({
      harness: "codex",
      externalSessionId: "rollout-9",
      sourcePath: "/c/sessions/rollout-9.jsonl",
    });
  }
  assert.equal(sched.timeouts.length, 1);

  sched.timeouts[0]();
  await flush();
  assert.equal(store.observed.length, 1);
});

test("FEA-3640: watcher activity shares one debounce with the Claude hook channel", () => {
  const store = fakeStore();
  const sched = fakeScheduler();
  const { service } = makeService({ store, scheduler: sched.scheduler });

  service.enqueueClaudeHook({
    hookType: "PostToolUse",
    sessionId: "sess-9",
    transcriptPath: "/p/sess-9.jsonl",
  });
  service.enqueueActivity({
    harness: "claude",
    externalSessionId: "sess-9",
    sourcePath: "/p/sess-9.jsonl",
  });

  assert.equal(sched.timeouts.length, 1);
});

test("FEA-3640: a harness with no raw transcript in the archive lane is left to the sweep", async () => {
  const store = fakeStore();
  const sched = fakeScheduler();
  const { service } = makeService({ store, scheduler: sched.scheduler });

  for (const harness of ["cursor", "copilot", "opencode"]) {
    service.enqueueActivity({
      harness,
      externalSessionId: "sess-9",
      sourcePath: "/some/source",
    });
  }
  await flush();

  assert.equal(sched.timeouts.length, 0);
  assert.equal(store.observed.length, 0);
});

test("FEA-3640: watcher activity enqueues the guard-resolved real path", async () => {
  const store = fakeStore();
  const sched = fakeScheduler();
  const { service } = makeService({
    store,
    scheduler: sched.scheduler,
    trustPath: () => "/real/c/rollout-9.jsonl",
  });

  service.enqueueActivity({
    harness: "codex",
    externalSessionId: "rollout-9",
    sourcePath: "/c/alias.jsonl",
  });
  sched.timeouts[0]();
  await flush();

  assert.equal(store.observed.length, 1);
  assert.equal(store.observed[0].sourcePath, "/real/c/rollout-9.jsonl");
});

test("FEA-3640: watcher activity honors the consent tier", async () => {
  const store = fakeStore();
  const sched = fakeScheduler();
  const { service } = makeService({
    store,
    scheduler: sched.scheduler,
    tierAllowed: false,
  });

  service.enqueueActivity({
    harness: "codex",
    externalSessionId: "rollout-9",
    sourcePath: "/c/rollout-9.jsonl",
  });
  sched.timeouts[0]();
  await flush();

  assert.equal(store.observed.length, 0);
});

test("FEA-3640: watcher activity is a no-op while the transcript flag is off", () => {
  const store = fakeStore();
  const sched = fakeScheduler();
  const { service } = makeService({
    store,
    scheduler: sched.scheduler,
    enabled: false,
  });

  service.enqueueActivity({
    harness: "codex",
    externalSessionId: "rollout-9",
    sourcePath: "/c/rollout-9.jsonl",
  });

  assert.equal(sched.timeouts.length, 0);
});
