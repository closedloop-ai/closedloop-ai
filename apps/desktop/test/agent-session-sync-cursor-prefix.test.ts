import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  resolveCursorPrefixBoundary,
  resolveOldestOwedUpdatedAt,
} from "../src/main/agent-sync/agent-session-sync-cursor-prefix.js";

const T0 = "2026-08-25T21:00:00.000Z";
const T1 = "2026-08-25T21:05:00.000Z";
const T2 = "2026-08-25T21:10:00.000Z";
const T3 = "2026-08-25T21:15:00.000Z";

function resolve(input: {
  unackedIds?: string[];
  queuedUpdatedAtById?: Record<string, string>;
  observedTopUpdatedAt?: string | null;
  observedIdsAtTopUpdatedAt?: string[];
  lastPersistedTopUpdatedAt?: string | null;
}) {
  return resolveCursorPrefixBoundary({
    unackedIds: input.unackedIds ?? [],
    queuedUpdatedAtById: new Map(
      Object.entries(input.queuedUpdatedAtById ?? {})
    ),
    observedTopUpdatedAt:
      input.observedTopUpdatedAt === undefined
        ? T3
        : input.observedTopUpdatedAt,
    observedIdsAtTopUpdatedAt: new Set(input.observedIdsAtTopUpdatedAt ?? []),
    lastPersistedTopUpdatedAt: input.lastPersistedTopUpdatedAt ?? null,
  });
}

describe("resolveCursorPrefixBoundary — the advance ISS-8041 adds", () => {
  it("records the OLDEST still-owed stamp, not the watermark above it", () => {
    const boundary = resolve({
      unackedIds: ["stuck"],
      queuedUpdatedAtById: { stuck: T1 },
      observedTopUpdatedAt: T3,
      observedIdsAtTopUpdatedAt: ["fresh"],
      lastPersistedTopUpdatedAt: T0,
    });
    assert.equal(boundary?.observedTopUpdatedAt, T1);
  });

  it("empties the tied-top set at a prefix boundary so the resume scan re-selects it", () => {
    const boundary = resolve({
      unackedIds: ["stuck"],
      queuedUpdatedAtById: { stuck: T1 },
      observedIdsAtTopUpdatedAt: ["fresh", "stuck"],
      lastPersistedTopUpdatedAt: T0,
    });
    assert.deepEqual([...(boundary?.observedIdsAtTopUpdatedAt ?? [])], []);
  });

  it("takes the minimum across BOTH lanes, not whichever id came first", () => {
    const boundary = resolve({
      unackedIds: ["late", "early", "middle"],
      queuedUpdatedAtById: { late: T3, early: T1, middle: T2 },
      lastPersistedTopUpdatedAt: T0,
    });
    assert.equal(boundary?.observedTopUpdatedAt, T1);
  });

  it("advances again as the oldest still-owed row changes", () => {
    const after = resolve({
      unackedIds: ["middle"],
      queuedUpdatedAtById: { middle: T2 },
      lastPersistedTopUpdatedAt: T1,
    });
    assert.equal(after?.observedTopUpdatedAt, T2);
  });
});

describe("resolveCursorPrefixBoundary — the refusals that make it safe", () => {
  it("refuses when ANY still-owed id has no recorded stamp", () => {
    const boundary = resolve({
      unackedIds: ["stuck", "resumed-from-outbox"],
      queuedUpdatedAtById: { stuck: T2 },
      lastPersistedTopUpdatedAt: T0,
    });
    assert.equal(
      boundary,
      null,
      "one unstamped id refuses the write outright, it does not merely drop out of the minimum"
    );
  });

  it("refuses a boundary at or below what was already written", () => {
    for (const lastPersisted of [T2, T3]) {
      assert.equal(
        resolve({
          unackedIds: ["corpus-oldest"],
          queuedUpdatedAtById: { "corpus-oldest": T2 },
          lastPersistedTopUpdatedAt: lastPersisted,
        }),
        null
      );
    }
  });

  it("refuses before the first scan has produced a watermark", () => {
    assert.equal(resolve({ observedTopUpdatedAt: null }), null);
  });
});

describe("resolveCursorPrefixBoundary — the drained path is unchanged", () => {
  it("records the live watermark and its EXACT tied-top set when nothing is owed", () => {
    const boundary = resolve({
      unackedIds: [],
      observedTopUpdatedAt: T3,
      observedIdsAtTopUpdatedAt: ["a", "b"],
      lastPersistedTopUpdatedAt: T0,
    });
    assert.equal(boundary?.observedTopUpdatedAt, T3);
    assert.deepEqual(
      [...(boundary?.observedIdsAtTopUpdatedAt ?? [])].sort(),
      ["a", "b"],
      "the drained write keeps the precise tied-top exclusion it always had"
    );
  });

  it("still writes a drained watermark that equals what was last persisted", () => {
    const boundary = resolve({
      unackedIds: [],
      observedTopUpdatedAt: T3,
      lastPersistedTopUpdatedAt: T3,
    });
    assert.equal(boundary?.observedTopUpdatedAt, T3);
  });
});

describe("resolveOldestOwedUpdatedAt — ISS-10429: the row the watermark waits on", () => {
  function oldest(unackedIds: string[], stamps: Record<string, string>) {
    return resolveOldestOwedUpdatedAt({
      unackedIds,
      queuedUpdatedAtById: new Map(Object.entries(stamps)),
    });
  }

  it("names the OLDEST stamp among the owed ids", () => {
    assert.equal(oldest(["b", "a", "c"], { a: T2, b: T1, c: T3 }), T1);
  });

  it("names nothing when nothing is owed", () => {
    assert.equal(oldest([], { stale: T0 }), null);
  });

  it("names nothing when an owed id has no live-scan stamp", () => {
    assert.equal(oldest(["a", "resumed"], { a: T1 }), null);
  });
});
