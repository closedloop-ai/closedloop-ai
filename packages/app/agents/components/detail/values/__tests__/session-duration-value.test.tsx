import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { SESSION_DURATION_TICK_MS } from "@repo/app/shared/lib/session-trace/timeline-duration";
import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SessionDurationValue,
  type SessionDurationValueSession,
} from "../session-duration-value";

const VALUE_TEST_ID = "duration-value";
const EM_DASH = "—";
const RETIRED_SUB_FACT_LABELS = /active|waiting on you|idle/i;
const RETIRED_QUALIFIER = /wall/i;

const STARTED_AT = "2026-07-30T10:00:00.000Z";
const ENDED_AT = "2026-07-30T14:54:00.000Z";

function renderValue(session: SessionDurationValueSession): string {
  render(
    <span data-testid={VALUE_TEST_ID}>
      <SessionDurationValue session={session} />
    </span>
  );
  return valueText();
}

function valueText(): string {
  return screen.getByTestId(VALUE_TEST_ID).textContent ?? "";
}

afterEach(() => {
  vi.useRealTimers();
});

describe("SessionDurationValue: one measure, no decomposition (#4409)", () => {
  it("prints the corrected headline alone — no sub-facts, no qualifier", () => {
    const text = renderValue({
      status: SESSION_STATUS.INACTIVE,
      startedAt: STARTED_AT,
      endedAt: ENDED_AT,
    });

    expect(text).toContain("4h 54m");
    expect(text).not.toMatch(RETIRED_QUALIFIER);
    expect(text).not.toMatch(RETIRED_SUB_FACT_LABELS);
  });

  it("REGRESSION: cannot render a component larger than the total beside it", () => {
    const text = renderValue({
      status: SESSION_STATUS.INACTIVE,
      startedAt: "2026-07-28T14:58:31.028Z",
      endedAt: "2026-07-29T22:02:53.365Z",
    });

    expect(text).toContain("31h 4m");
    expect(text).not.toContain("170h");
    expect(text).not.toContain("40h");
    expect(text).not.toMatch(RETIRED_SUB_FACT_LABELS);
  });

  it("renders the shared em-dash when the span is unmeasurable, never a fabricated 0s", () => {
    const text = renderValue({
      status: SESSION_STATUS.INACTIVE,
      startedAt: STARTED_AT,
      endedAt: null,
    });

    expect(text).toBe(EM_DASH);
  });

  it("keeps timing a legacy raw 'stale' status now that it folds to Active (ISS-10364)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-30T12:00:00.000Z"));
    const text = renderValue({
      status: "stale",
      startedAt: STARTED_AT,
      endedAt: null,
    });

    expect(text).toContain("2h 0m");
    expect(text).not.toContain(EM_DASH);
  });

  it("renders the em-dash for a terminal row with no end instant (whitlockk)", () => {
    expect(
      renderValue({ status: "error", startedAt: STARTED_AT, endedAt: null })
    ).toBe(EM_DASH);
  });
});

describe("SessionDurationValue: a running session's number advances (#4409)", () => {
  it("re-reads the clock on the shared tick instead of freezing at mount", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-30T12:00:00.000Z"));
    renderValue({
      status: SESSION_STATUS.ACTIVE,
      startedAt: STARTED_AT,
      endedAt: null,
    });
    expect(valueText()).toContain("2h 0m");

    act(() => {
      vi.advanceTimersByTime(SESSION_DURATION_TICK_MS * 2);
    });
    expect(valueText()).toContain("2h 1m");
  });

  it("keeps ticking for a run that is waiting on a human", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-30T12:00:00.000Z"));
    renderValue({
      endedAt: null,
      startedAt: STARTED_AT,
      status: "waiting",
    });
    expect(valueText()).toContain("2h 0m");

    act(() => {
      vi.advanceTimersByTime(SESSION_DURATION_TICK_MS * 2);
    });
    expect(valueText()).toContain("2h 1m");
  });

  it("ignores a stale endedAt while the session is still running", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-30T13:00:00.000Z"));
    expect(
      renderValue({
        status: SESSION_STATUS.ACTIVE,
        startedAt: STARTED_AT,
        endedAt: ENDED_AT,
      })
    ).toContain("3h 0m");
  });

  it("runs NO timer once the window is bounded", () => {
    vi.useFakeTimers();
    renderValue({
      status: SESSION_STATUS.INACTIVE,
      startedAt: STARTED_AT,
      endedAt: ENDED_AT,
    });
    expect(vi.getTimerCount()).toBe(0);
  });
});
