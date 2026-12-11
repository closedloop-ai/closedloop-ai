import assert from "node:assert/strict";
import { describe, test } from "vitest";
import {
  classifyStaleRow,
  StaleRowAdmission,
} from "../src/main/collectors/engine/data-revision.js";
import { groupTerminalStaleByHarness } from "../src/main/collectors/engine/data-revision-rebuild-stale-selection.js";
import { SESSION_TIMESTAMP_EPOCH } from "../src/main/database/session-timestamp-form.js";

const NOW = new Date("2026-06-07T12:00:00.000Z");
const HOUR_MS = 60 * 60 * 1000;

function hoursAgo(n: number): string {
  return new Date(NOW.getTime() - n * HOUR_MS).toISOString();
}

function counters(): {
  skippedActive: number;
  wedgedActiveAdmitted: number;
  owedLiveCapture: number;
  nextLiveCaptureAdmissionAtMs: number | null;
} {
  return {
    skippedActive: 0,
    wedgedActiveAdmitted: 0,
    owedLiveCapture: 0,
    nextLiveCaptureAdmissionAtMs: null,
  };
}

describe("ISS-8601: classifyStaleRow", () => {
  test("a terminal row is rebuildable regardless of age", () => {
    for (const status of ["inactive", "error"]) {
      assert.equal(
        classifyStaleRow({ status, lastActivityAt: hoursAgo(0) }, NOW),
        StaleRowAdmission.Terminal,
        `${status} is terminal even when it just ended`
      );
    }
  });

  test("a non-terminal row silent past the bound is WEDGED, not live", () => {
    assert.equal(
      classifyStaleRow({ status: "active", lastActivityAt: hoursAgo(48) }, NOW),
      StaleRowAdmission.WedgedNonTerminal
    );
    assert.equal(
      classifyStaleRow(
        { status: "running", lastActivityAt: hoursAgo(48) },
        NOW
      ),
      StaleRowAdmission.WedgedNonTerminal,
      "the bound is about silence, not about which non-terminal spelling"
    );
  });

  test("a non-terminal row active within the bound is a LIVE capture", () => {
    assert.equal(
      classifyStaleRow({ status: "active", lastActivityAt: hoursAgo(1) }, NOW),
      StaleRowAdmission.LiveCapture
    );
  });

  test("the bound is STRICTLY greater than 24h, at both sides of the edge", () => {
    assert.equal(
      classifyStaleRow({ status: "active", lastActivityAt: hoursAgo(24) }, NOW),
      StaleRowAdmission.LiveCapture,
      "exactly 24h is NOT yet stale"
    );
    assert.equal(
      classifyStaleRow(
        {
          status: "active",
          lastActivityAt: new Date(
            NOW.getTime() - 24 * HOUR_MS - 1
          ).toISOString(),
        },
        NOW
      ),
      StaleRowAdmission.WedgedNonTerminal,
      "24h + 1ms is stale"
    );
  });

  test("FAILS CLOSED: an anchor we cannot read is treated as a live capture", () => {
    for (const lastActivityAt of [
      undefined,
      null,
      "",
      "not-a-timestamp",
    ] as const) {
      assert.equal(
        classifyStaleRow({ status: "active", lastActivityAt }, NOW),
        StaleRowAdmission.LiveCapture,
        `an anchor of ${JSON.stringify(lastActivityAt)} must not admit the row`
      );
    }
  });

  test("the 1970 DEFAULT fails closed — it is a default, not evidence", () => {
    assert.equal(
      classifyStaleRow(
        { status: "active", lastActivityAt: SESSION_TIMESTAMP_EPOCH },
        NOW
      ),
      StaleRowAdmission.LiveCapture
    );
  });

  test("a terminal row at the epoch default is still rebuildable", () => {
    assert.equal(
      classifyStaleRow(
        { status: "inactive", lastActivityAt: SESSION_TIMESTAMP_EPOCH },
        NOW
      ),
      StaleRowAdmission.Terminal
    );
  });
});

describe("ISS-8601: groupTerminalStaleByHarness", () => {
  test("admits terminal and wedged rows, skips live ones, and counts each", () => {
    const summary = counters();
    const grouped = groupTerminalStaleByHarness(
      [
        {
          id: "t",
          harness: "claude",
          status: "inactive",
          lastActivityAt: hoursAgo(1),
        },
        {
          id: "w",
          harness: "claude",
          status: "active",
          lastActivityAt: hoursAgo(48),
        },
        {
          id: "l",
          harness: "claude",
          status: "active",
          lastActivityAt: hoursAgo(1),
        },
      ],
      summary,
      NOW
    );

    assert.deepEqual([...(grouped.get("claude") ?? [])].sort(), ["t", "w"]);
    assert.equal(summary.skippedActive, 1, "only the live capture is skipped");
    assert.equal(
      summary.wedgedActiveAdmitted,
      1,
      "the wedged row is counted so the backstop firing is visible in the log"
    );
  });

  test("a terminal row does NOT inflate the wedged counter", () => {
    const summary = counters();
    groupTerminalStaleByHarness(
      [
        {
          id: "t",
          harness: "claude",
          status: "inactive",
          lastActivityAt: hoursAgo(99),
        },
      ],
      summary,
      NOW
    );
    assert.equal(summary.wedgedActiveAdmitted, 0);
  });

  test("an admitted wedged row keeps its harness grouping", () => {
    const summary = counters();
    const grouped = groupTerminalStaleByHarness(
      [
        {
          id: "a",
          harness: "codex",
          status: "active",
          lastActivityAt: hoursAgo(48),
        },
        {
          id: "b",
          harness: null,
          status: "active",
          lastActivityAt: hoursAgo(48),
        },
      ],
      summary,
      NOW
    );
    assert.deepEqual([...(grouped.get("codex") ?? [])], ["a"]);
    assert.deepEqual(
      [...(grouped.get("") ?? [])],
      ["b"],
      "a null harness keys ''"
    );
  });

  test("a row with no anchor at all is skipped, not grouped", () => {
    const summary = counters();
    const grouped = groupTerminalStaleByHarness(
      [{ id: "x", harness: "claude", status: "active" }],
      summary,
      NOW
    );
    assert.equal(grouped.size, 0);
    assert.equal(summary.skippedActive, 1);
    assert.equal(summary.wedgedActiveAdmitted, 0);
  });
});
