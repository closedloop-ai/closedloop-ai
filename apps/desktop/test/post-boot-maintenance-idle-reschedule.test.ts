import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { scheduleWhenRendererIdle } from "../src/main/dashboard/post-boot-maintenance-idle-reschedule.js";

type Scheduled = { fn: () => void; ms: number; handle: number };

const IDLE_REASON = /renderer idle/;
const CEILING_REASON = /still active/;

function fakeSchedule(startMs = 0) {
  let nowMs = startMs;
  let nextHandle = 1;
  let pending: Scheduled | null = null;
  return {
    now: () => nowMs,
    timers: {
      set: (fn: () => void, ms: number) => {
        const handle = nextHandle++;
        pending = { fn, ms, handle };
        return handle as unknown as ReturnType<typeof setTimeout>;
      },
      clear: (handle: ReturnType<typeof setTimeout>) => {
        if (pending && pending.handle === (handle as unknown as number)) {
          pending = null;
        }
      },
    },
    tick: () => {
      const due = pending;
      if (!due) {
        throw new Error("expected a pending poll");
      }
      nowMs += due.ms;
      pending = null;
      due.fn();
    },
    hasPending: () => pending !== null,
  };
}

describe("ISS-8601: scheduleWhenRendererIdle", () => {
  test("fires once at the first poll when the renderer is already idle", () => {
    const clock = fakeSchedule();
    let runs = 0;
    scheduleWhenRendererIdle({
      hasRecentRendererRead: () => false,
      run: () => {
        runs++;
      },
      log: () => {},
      now: clock.now,
      timers: clock.timers,
    });

    assert.equal(runs, 0, "nothing runs synchronously — it waits a poll first");
    clock.tick();
    assert.equal(runs, 1);
    assert.equal(clock.hasPending(), false, "settled, so nothing is re-armed");
  });

  test("defers while the renderer is busy, then fires on the first idle poll", () => {
    const clock = fakeSchedule();
    let busy = true;
    let runs = 0;
    scheduleWhenRendererIdle({
      hasRecentRendererRead: () => busy,
      run: () => {
        runs++;
      },
      log: () => {},
      now: clock.now,
      timers: clock.timers,
    });

    clock.tick();
    assert.equal(runs, 0, "busy: deferred");
    assert.equal(clock.hasPending(), true, "and re-armed");
    clock.tick();
    assert.equal(runs, 0, "still busy: still deferred");

    busy = false;
    clock.tick();
    assert.equal(runs, 1);
  });

  test("fires at the CEILING even though the renderer never goes idle", () => {
    const clock = fakeSchedule();
    let runs = 0;
    scheduleWhenRendererIdle({
      hasRecentRendererRead: () => true,
      run: () => {
        runs++;
      },
      log: () => {},
      pollMs: 1000,
      ceilingMs: 3000,
      now: clock.now,
      timers: clock.timers,
    });

    clock.tick();
    clock.tick();
    assert.equal(runs, 0, "not yet at the ceiling");
    clock.tick();
    assert.equal(
      runs,
      1,
      "the ceiling fires it despite a permanently busy renderer"
    );
    assert.equal(clock.hasPending(), false);
  });

  test("the ceiling wins when a poll and the ceiling fall on the same tick", () => {
    const clock = fakeSchedule();
    let runs = 0;
    scheduleWhenRendererIdle({
      hasRecentRendererRead: () => true,
      run: () => {
        runs++;
      },
      pollMs: 1000,
      ceilingMs: 1000,
      log: () => {},
      now: clock.now,
      timers: clock.timers,
    });

    clock.tick();
    assert.equal(runs, 1);
  });

  test("an absent renderer signal reads as idle", () => {
    const clock = fakeSchedule();
    let runs = 0;
    scheduleWhenRendererIdle({
      run: () => {
        runs++;
      },
      log: () => {},
      now: clock.now,
      timers: clock.timers,
    });
    clock.tick();
    assert.equal(runs, 1);
  });

  test("cancel() before the first poll suppresses the run", () => {
    const clock = fakeSchedule();
    let runs = 0;
    const handle = scheduleWhenRendererIdle({
      hasRecentRendererRead: () => false,
      run: () => {
        runs++;
      },
      log: () => {},
      now: clock.now,
      timers: clock.timers,
    });

    handle.cancel();
    assert.equal(clock.hasPending(), false, "the armed timer is cleared");
    assert.equal(runs, 0);
  });

  test("cancel() AFTER busy polls still suppresses the run", () => {
    const clock = fakeSchedule();
    let runs = 0;
    const handle = scheduleWhenRendererIdle({
      hasRecentRendererRead: () => true,
      run: () => {
        runs++;
      },
      log: () => {},
      now: clock.now,
      timers: clock.timers,
    });

    clock.tick();
    clock.tick();
    assert.equal(clock.hasPending(), true);
    handle.cancel();
    assert.equal(clock.hasPending(), false);
    assert.equal(runs, 0);
  });

  test("a poll that fires after cancel() is a no-op (the latch, not just the timer)", () => {
    const clock = fakeSchedule();
    let runs = 0;
    let captured: (() => void) | null = null;
    const handle = scheduleWhenRendererIdle({
      hasRecentRendererRead: () => false,
      run: () => {
        runs++;
      },
      log: () => {},
      now: clock.now,
      timers: {
        set: (fn) => {
          captured = fn;
          return 1 as unknown as ReturnType<typeof setTimeout>;
        },
        clear: () => {},
      },
    });

    handle.cancel();
    assert.ok(captured, "a poll was scheduled");
    (captured as unknown as () => void)();
    assert.equal(runs, 0, "the latch refuses the late fire");
  });

  test("logs the reason it fired, so an operator can tell idle from ceiling", () => {
    const idleLogs: string[] = [];
    const idleClock = fakeSchedule();
    scheduleWhenRendererIdle({
      hasRecentRendererRead: () => false,
      run: () => {},
      log: (m) => idleLogs.push(m),
      now: idleClock.now,
      timers: idleClock.timers,
    });
    idleClock.tick();

    const ceilingLogs: string[] = [];
    const ceilingClock = fakeSchedule();
    scheduleWhenRendererIdle({
      hasRecentRendererRead: () => true,
      run: () => {},
      pollMs: 1000,
      ceilingMs: 1000,
      log: (m) => ceilingLogs.push(m),
      now: ceilingClock.now,
      timers: ceilingClock.timers,
    });
    ceilingClock.tick();

    assert.match(idleLogs.join("\n"), IDLE_REASON);
    assert.match(ceilingLogs.join("\n"), CEILING_REASON);
  });

  test("ISS-14472: names what the re-arm follows, defaulting to the timed-out import", () => {
    const logs: string[] = [];
    for (const after of [undefined, "a failed data-revision rebuild"]) {
      const clock = fakeSchedule();
      scheduleWhenRendererIdle({
        hasRecentRendererRead: () => false,
        run: () => {},
        log: (m) => logs.push(m),
        now: clock.now,
        timers: clock.timers,
        ...(after ? { after } : {}),
      });
      clock.tick();
    }
    assert.deepEqual(logs, [
      "post-boot maintenance re-armed after a timed-out boot import (renderer idle)",
      "post-boot maintenance re-armed after a failed data-revision rebuild (renderer idle)",
    ]);
  });
});
