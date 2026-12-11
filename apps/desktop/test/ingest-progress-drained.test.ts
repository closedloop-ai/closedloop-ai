import assert from "node:assert/strict";
import { test } from "vitest";
import { createTracker } from "./helpers/ingest-progress-fixture.js";

test("nothing has been tracked yet, so drained asserts nothing", () => {
  const { tracker } = createTracker();

  assert.equal(tracker.snapshot().drained, false, "no pass has begun");

  tracker.markPreparing("claude");
  assert.equal(
    tracker.snapshot().drained,
    false,
    "a running source scan is not a drained queue"
  );
});

test("a finished pass with nothing left behind reports drained", () => {
  const { tracker } = createTracker();

  tracker.beginPass("claude", 3);
  assert.equal(
    tracker.snapshot().drained,
    false,
    "the pass is in flight, whatever the counters say"
  );
  for (let index = 0; index < 3; index += 1) {
    tracker.advance("claude", 0, 0);
  }
  assert.deepEqual(tracker.snapshot().byHarness, [
    { harness: "claude", total: 3, processed: 3 },
  ]);
  assert.equal(tracker.snapshot().drained, false);

  tracker.settlePass("claude");
  assert.equal(tracker.snapshot().drained, true);
});

test("a re-entrant plateau is never drained, even with preparing off", () => {
  const { tracker } = createTracker();

  tracker.beginPass("claude", 2);
  tracker.advance("claude", 0, 0);
  tracker.advance("claude", 0, 0);
  const plateau = tracker.snapshot();
  assert.equal(plateau.processed, plateau.total, "the counters plateau");
  assert.equal(plateau.preparing, false, "and the scan flag is off");
  assert.equal(plateau.drained, false, "but the pass is still running");

  tracker.beginPass("claude", 2);
  assert.deepEqual(tracker.snapshot().byHarness, [
    { harness: "claude", total: 4, processed: 2 },
  ]);
});

test("a settled pass that left a source retryable is not drained", () => {
  const { tracker } = createTracker();

  tracker.beginPass("claude", 4);
  tracker.advance("claude", 0, 0);
  tracker.advance("claude", 0, 0);
  tracker.advance("claude", 0, 0);
  tracker.advance("claude", 0, 0, false);
  tracker.settlePass("claude");

  const snapshot = tracker.snapshot();
  assert.deepEqual(snapshot.byHarness, [
    { harness: "claude", total: 4, processed: 4 },
  ]);
  assert.equal(snapshot.drained, false);
});

test("an abandoned pass is not drained, and one settled harness cannot cover another", () => {
  const { tracker } = createTracker();

  tracker.beginPass("claude", 2);
  tracker.advance("claude", 0, 0);
  tracker.advance("claude", 0, 0);
  tracker.settlePass("claude");
  assert.equal(tracker.snapshot().drained, true);

  tracker.beginPass("codex", 2);
  assert.equal(
    tracker.snapshot().drained,
    false,
    "a second harness's pass is in flight"
  );
  tracker.advance("codex", 0, 0);
  tracker.advance("codex", 0, 0);
  tracker.abandonPass("codex", "import rejected");
  assert.equal(
    tracker.snapshot().drained,
    false,
    "an abandon is never a drained outcome, whatever the counters reached"
  );
});

test("resetForStop clears the recorded shortfall with the rest of the pass state", () => {
  const { tracker } = createTracker();

  tracker.beginPass("claude", 2);
  tracker.advance("claude", 0, 0, false);
  tracker.advance("claude", 0, 0, false);
  tracker.settlePass("claude");
  assert.equal(tracker.snapshot().drained, false);

  tracker.resetForStop();
  assert.equal(
    tracker.snapshot().drained,
    false,
    "a cleared tracker has tracked nothing, so it asserts nothing"
  );

  tracker.beginPass("codex", 1);
  tracker.advance("codex", 0, 0);
  tracker.settlePass("codex");
  assert.equal(tracker.snapshot().drained, true);
});
