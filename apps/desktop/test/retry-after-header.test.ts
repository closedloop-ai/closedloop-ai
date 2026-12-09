import assert from "node:assert/strict";
import { test } from "vitest";
import { parseRetryAfterMs } from "../src/main/transcript/retry-after-header.js";

const NOW_MS = Date.parse("2026-07-09T00:00:00.000Z");

test("ISS-8689: delta-seconds parses to milliseconds", () => {
  assert.equal(parseRetryAfterMs("60", NOW_MS), 60_000);
  assert.equal(parseRetryAfterMs("3600", NOW_MS), 3_600_000);
  assert.equal(
    parseRetryAfterMs("  120  ", NOW_MS),
    120_000,
    "surrounding whitespace is not a malformed header"
  );
});

test("ISS-8689: a zero delta is a real instruction, not an absent one", () => {
  assert.equal(parseRetryAfterMs("0", NOW_MS), 0);
});

test("ISS-8689: the HTTP-date form resolves against the caller's clock", () => {
  assert.equal(
    parseRetryAfterMs("Wed, 09 Jul 2026 01:00:00 GMT", NOW_MS),
    3_600_000,
    "an hour out is an hour's wait"
  );
});

test("ISS-8689: an HTTP-date already in the past is an elapsed wait, not a rejection", () => {
  assert.equal(parseRetryAfterMs("Tue, 08 Jul 2026 23:00:00 GMT", NOW_MS), 0);
});

test("ISS-8689: an unreadable header is undefined, never a guessed wait", () => {
  for (const header of [
    null,
    undefined,
    "",
    "   ",
    "soon",
    "-5",
    "1.5",
    "NaN",
    "60s",
    "Retry-After: 60",
  ]) {
    assert.equal(
      parseRetryAfterMs(header, NOW_MS),
      undefined,
      `"${String(header)}" is not a wait this lane can honor`
    );
  }
});

test("ISS-8689: an absurd delta is refused rather than clamped", () => {
  assert.equal(parseRetryAfterMs("31536000", NOW_MS), undefined);
  assert.equal(
    parseRetryAfterMs("Fri, 09 Jul 2027 00:00:00 GMT", NOW_MS),
    undefined
  );
});
