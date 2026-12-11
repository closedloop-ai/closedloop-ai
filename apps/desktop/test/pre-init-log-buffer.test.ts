import assert from "node:assert/strict";
import { test } from "vitest";
import { PreInitLogBuffer } from "../src/main/logging/pre-init-log-buffer.js";

const LEVEL_INFO = "info";
const LEVEL_WARN = "warn";

test("lines written before initialization are held, not written", () => {
  const buffer = new PreInitLogBuffer<string>(10);

  assert.equal(
    buffer.capture(LEVEL_INFO, "Desktop launch: pid=1 platform=darwin"),
    true,
    "the buffer takes responsibility for the line, so the caller must not write it"
  );
  assert.equal(buffer.capture(LEVEL_WARN, "userData migration failed"), true);

  assert.deepEqual(buffer.drain(), [
    { level: LEVEL_INFO, line: "Desktop launch: pid=1 platform=darwin" },
    { level: LEVEL_WARN, line: "userData migration failed" },
  ]);
});

test("draining is one-way, so the replay cannot be re-buffered", () => {
  const buffer = new PreInitLogBuffer<string>(10);
  buffer.capture(LEVEL_INFO, "held");

  const drained = buffer.drain();
  assert.equal(drained.length, 1);

  assert.equal(
    buffer.capture(LEVEL_INFO, "held"),
    false,
    "replaying a drained line must fall through to the real transport"
  );
  assert.equal(
    buffer.capture(LEVEL_INFO, "after init"),
    false,
    "post-initialization writes are never buffered"
  );
  assert.deepEqual(buffer.drain(), [], "a drained buffer holds nothing");
});

test("the buffer is bounded and keeps the EARLIEST lines", () => {
  const buffer = new PreInitLogBuffer<string>(2);

  buffer.capture(LEVEL_INFO, "first");
  buffer.capture(LEVEL_INFO, "second");
  assert.equal(
    buffer.capture(LEVEL_INFO, "third"),
    true,
    "an over-cap line is still the buffer's responsibility — it must not be written early"
  );

  assert.deepEqual(buffer.drain(), [
    { level: LEVEL_INFO, line: "first" },
    { level: LEVEL_INFO, line: "second" },
  ]);
  assert.equal(buffer.dropped, 1);
});
