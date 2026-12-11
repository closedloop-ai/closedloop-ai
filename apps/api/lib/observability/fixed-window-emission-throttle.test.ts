import { describe, expect, it } from "vitest";
import {
  EmissionRollupCause,
  FIXED_WINDOW_EMISSION_MAX_ENTRIES,
  FixedWindowEmissionThrottle,
} from "./fixed-window-emission-throttle";

const WINDOW_MS = 60_000;

type RosterKeyParts = {
  organizationId: string;
  sessionId: string;
  reason: string;
};

function rosterKey(parts: RosterKeyParts): string {
  return [parts.organizationId, parts.sessionId, parts.reason].join("|");
}

describe("FixedWindowEmissionThrottle", () => {
  it("emits the first occurrence in a window and suppresses the rest", () => {
    const throttle = new FixedWindowEmissionThrottle<string>({
      windowMs: WINDOW_MS,
    });

    expect(throttle.record("k", "k", 0)).toEqual({
      emit: true,
      flushedSuppressedCount: 0,
    });
    for (let i = 1; i < 500; i += 1) {
      expect(throttle.record("k", "k", i)).toEqual({
        emit: false,
        flushedSuppressedCount: 0,
      });
    }
  });

  it("flushes the suppressed total when the window rolls over", () => {
    const throttle = new FixedWindowEmissionThrottle<string>({
      windowMs: WINDOW_MS,
    });

    throttle.record("k", "k", 0);
    throttle.record("k", "k", 1);
    throttle.record("k", "k", 2);

    expect(throttle.record("k", "k", WINDOW_MS)).toEqual({
      emit: true,
      flushedSuppressedCount: 2,
    });
  });

  it("bounds its keyspace under a flood of DISTINCT org/session/reason keys", () => {
    const maxEntries = 8;
    const throttle = new FixedWindowEmissionThrottle<RosterKeyParts>({
      windowMs: WINDOW_MS,
      maxEntries,
    });

    for (let i = 0; i < 400; i += 1) {
      const parts: RosterKeyParts = {
        organizationId: `org-${i}`,
        sessionId: `session-${i}`,
        reason: `reason-${i}`,
      };
      throttle.record(rosterKey(parts), parts, 0);
      expect(throttle.size).toBeLessThanOrEqual(maxEntries);
    }

    expect(throttle.size).toBe(maxEntries);
  });

  it("flushes an evicted key's suppressed count instead of dropping it", () => {
    const flushed: Array<{ sessionId: string; count: number }> = [];
    const throttle = new FixedWindowEmissionThrottle<RosterKeyParts>({
      windowMs: WINDOW_MS,
      maxEntries: 1,
      onFlush: (parts, count) => {
        flushed.push({ sessionId: parts.sessionId, count });
      },
    });
    const victim: RosterKeyParts = {
      organizationId: "org-a",
      sessionId: "session-a",
      reason: "unreadable_members",
    };
    const intruder: RosterKeyParts = {
      organizationId: "org-b",
      sessionId: "session-b",
      reason: "unreadable_members",
    };

    throttle.record(rosterKey(victim), victim, 0);
    throttle.record(rosterKey(victim), victim, 1);
    throttle.record(rosterKey(victim), victim, 2);
    throttle.record(rosterKey(intruder), intruder, 3);

    expect(flushed).toEqual([{ sessionId: "session-a", count: 2 }]);
  });

  it("does not flush an evicted key that suppressed nothing", () => {
    const flushed: number[] = [];
    const throttle = new FixedWindowEmissionThrottle<string>({
      windowMs: WINDOW_MS,
      maxEntries: 1,
      onFlush: (_context, count) => {
        flushed.push(count);
      },
    });

    throttle.record("a", "a", 0);
    throttle.record("b", "b", 1);

    expect(flushed).toEqual([]);
  });

  it("throttles distinct keys independently", () => {
    const throttle = new FixedWindowEmissionThrottle<string>({
      windowMs: WINDOW_MS,
    });

    expect(throttle.record("a", "a", 0).emit).toBe(true);
    expect(throttle.record("b", "b", 0).emit).toBe(true);
    expect(throttle.record("a", "a", 1).emit).toBe(false);
  });

  it("defaults to a bounded keyspace when no cap is supplied", () => {
    expect(Number.isFinite(FIXED_WINDOW_EMISSION_MAX_ENTRIES)).toBe(true);
    const throttle = new FixedWindowEmissionThrottle<string>({ maxEntries: 3 });
    for (let i = 0; i < 50; i += 1) {
      throttle.record(`k-${i}`, `k-${i}`, 0);
    }
    expect(throttle.size).toBe(3);
  });

  it("spends a raised per-window budget before suppressing, and rolls the rest up", () => {
    const BUDGET = 3;
    const throttle = new FixedWindowEmissionThrottle<string>({
      windowMs: WINDOW_MS,
      maxPerWindow: BUDGET,
    });

    const emitted = Array.from(
      { length: BUDGET + 2 },
      (_, index) => throttle.record("k", "k", index).emit
    );

    expect(emitted).toEqual([true, true, true, false, false]);
    expect(throttle.record("k", "k", WINDOW_MS).flushedSuppressedCount).toBe(2);
  });

  it("preserves weighted occurrences through a suppressed rollup", () => {
    const throttle = new FixedWindowEmissionThrottle<string>({
      windowMs: WINDOW_MS,
    });

    expect(throttle.recordOccurrences("k", "k", 0, 5)).toEqual({
      emit: true,
      flushedSuppressedCount: 0,
    });
    expect(throttle.recordOccurrences("k", "k", 1, 7)).toEqual({
      emit: false,
      flushedSuppressedCount: 0,
    });
    expect(throttle.recordOccurrences("k", "k", WINDOW_MS, 3)).toEqual({
      emit: true,
      flushedSuppressedCount: 7,
    });
  });

  it("refuses invalid occurrence weights", () => {
    const throttle = new FixedWindowEmissionThrottle<string>();

    expect(() => throttle.recordOccurrences("k", "k", 0, 0)).toThrow(
      "occurrences must be a positive safe integer"
    );
    expect(() => throttle.recordOccurrences("k", "k", 0, 1.5)).toThrow(
      "occurrences must be a positive safe integer"
    );
  });

  it("drains a closed window's suppressed count without the key being touched again", () => {
    const flushed: number[] = [];
    const throttle = new FixedWindowEmissionThrottle<string>({
      windowMs: WINDOW_MS,
      onFlush: (_context, count) => {
        flushed.push(count);
      },
    });

    throttle.record("k", "k", 0);
    throttle.record("k", "k", 1);
    throttle.record("k", "k", 2);

    expect(throttle.drainExpired(WINDOW_MS * 2)).toBe(1);
    expect(flushed).toEqual([2]);
    expect(throttle.size).toBe(0);
    expect(throttle.drainExpired(WINDOW_MS * 10)).toBe(0);
    expect(flushed).toEqual([2]);
  });

  it("leaves a live window alone", () => {
    const flushed: number[] = [];
    const throttle = new FixedWindowEmissionThrottle<string>({
      windowMs: WINDOW_MS,
      onFlush: (_context, count) => {
        flushed.push(count);
      },
    });

    throttle.record("k", "k", 0);
    throttle.record("k", "k", 1);

    expect(throttle.drainExpired(WINDOW_MS - 1)).toBe(0);
    expect(flushed).toEqual([]);
    expect(throttle.size).toBe(1);
  });

  it("drains a closed window that suppressed nothing without calling onFlush", () => {
    const flushed: number[] = [];
    const throttle = new FixedWindowEmissionThrottle<string>({
      windowMs: WINDOW_MS,
      onFlush: (_context, count) => {
        flushed.push(count);
      },
    });

    throttle.record("k", "k", 0);

    expect(throttle.drainExpired(WINDOW_MS)).toBe(1);
    expect(flushed).toEqual([]);
  });

  it("defers a key whose window closed early, then still drains it", () => {
    const flushed: number[] = [];
    const throttle = new FixedWindowEmissionThrottle<string>({
      windowMs: WINDOW_MS,
      onFlush: (_context, count) => {
        flushed.push(count);
      },
    });

    throttle.record("k", "k", 0);
    throttle.record("k", "k", WINDOW_MS / 2);

    expect(throttle.drainExpired(WINDOW_MS)).toBe(0);
    expect(flushed).toEqual([]);

    expect(throttle.drainExpired(WINDOW_MS + WINDOW_MS / 2)).toBe(1);
    expect(flushed).toEqual([1]);
  });

  it("drains every expired key in one pass", () => {
    const flushed: string[] = [];
    const throttle = new FixedWindowEmissionThrottle<string>({
      windowMs: WINDOW_MS,
      onFlush: (context) => {
        flushed.push(context);
      },
    });

    for (const key of ["a", "b", "c"]) {
      throttle.record(key, key, 0);
      throttle.record(key, key, 1);
    }

    expect(throttle.drainExpired(WINDOW_MS + 1)).toBe(3);
    expect(flushed).toEqual(["a", "b", "c"]);
    expect(throttle.size).toBe(0);
  });

  it("reports which terminal path materialised each suppressed count", () => {
    const flushed: Array<{ context: string; count: number; cause: string }> =
      [];
    const throttle = new FixedWindowEmissionThrottle<string>({
      windowMs: WINDOW_MS,
      maxEntries: 1,
      onFlush: (context, count, cause) => {
        flushed.push({ context, count, cause });
      },
    });

    throttle.record("evicted", "evicted", 0);
    throttle.record("evicted", "evicted", 1);
    throttle.record("evicted", "evicted", 2);
    throttle.record("survivor", "survivor", 3);

    expect(flushed).toEqual([
      { context: "evicted", count: 2, cause: EmissionRollupCause.Eviction },
    ]);

    throttle.record("survivor", "survivor", 4);
    throttle.drainExpired(WINDOW_MS * 2);

    expect(flushed).toEqual([
      { context: "evicted", count: 2, cause: EmissionRollupCause.Eviction },
      { context: "survivor", count: 1, cause: EmissionRollupCause.Expiry },
    ]);
  });

  it("defaults the per-window budget to one, so an existing caller is unchanged", () => {
    const throttle = new FixedWindowEmissionThrottle<string>({
      windowMs: WINDOW_MS,
    });

    expect(throttle.record("k", "k", 0).emit).toBe(true);
    expect(throttle.record("k", "k", 1).emit).toBe(false);
  });
});
