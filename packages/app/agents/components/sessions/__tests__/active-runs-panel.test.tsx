import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ACTIVE_RUN_STALL_TIMEOUT_MS } from "../../../lib/active-runs";
import { ActiveRunsPanel } from "../active-runs-panel";
import { createAgentSessionListItemFixture } from "../session-list-fixtures";

const NOW = new Date(2025, 5, 11, 12, 0, 0);
const NOW_MS = NOW.getTime();
const PAST_STALL_MS = 60_000;
const STALLED_LABEL = "Stalled";

afterEach(() => {
  vi.useRealTimers();
});

describe("ActiveRunsPanel clock", () => {
  it("classifies from the pinned clock rather than the real one", () => {
    const { unmount } = render(
      <ActiveRunsPanel
        getSessionHref={hrefFor}
        isLoading={false}
        items={[nearlyStalled()]}
        pinnedNowMs={NOW_MS}
      />
    );
    expect(screen.queryByText(STALLED_LABEL)).toBeNull();
    unmount();

    render(
      <ActiveRunsPanel
        getSessionHref={hrefFor}
        isLoading={false}
        items={[nearlyStalled()]}
        pinnedNowMs={NOW_MS + PAST_STALL_MS}
      />
    );
    expect(screen.getByText(STALLED_LABEL)).toBeInTheDocument();
  });

  it("holds a pinned clock still when the tick interval would fire", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);

    render(
      <ActiveRunsPanel
        getSessionHref={hrefFor}
        isLoading={false}
        items={[nearlyStalled()]}
        pinnedNowMs={NOW_MS}
      />
    );
    expect(screen.queryByText(STALLED_LABEL)).toBeNull();

    act(() => {
      vi.advanceTimersByTime(PAST_STALL_MS);
    });

    expect(screen.queryByText(STALLED_LABEL)).toBeNull();
  });

  it("still ticks on the real clock when no clock is pinned", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);

    render(
      <ActiveRunsPanel
        getSessionHref={hrefFor}
        isLoading={false}
        items={[nearlyStalled()]}
      />
    );
    expect(screen.queryByText(STALLED_LABEL)).toBeNull();

    act(() => {
      vi.advanceTimersByTime(PAST_STALL_MS);
    });

    expect(screen.getByText(STALLED_LABEL)).toBeInTheDocument();
  });
});

function hrefFor(run: { id: string }): string {
  return `/sessions/${run.id}`;
}

function nearlyStalled() {
  return createAgentSessionListItemFixture({
    id: "ses-nearly-stalled",
    name: "Nearly stalled run",
    status: SESSION_STATUS.ACTIVE,
    harness: "claude",
    endedAt: null,
    startedAt: new Date(NOW_MS - 10 * 60 * 1000),
    lastActivityAt: new Date(NOW_MS - (ACTIVE_RUN_STALL_TIMEOUT_MS - 30_000)),
    phases: [
      {
        key: "stream",
        label: "Streaming turn",
        dur: "2m",
        cost: "$0",
        cIn: 0,
        cOut: 0,
        cCache: 0,
      },
    ],
  });
}
