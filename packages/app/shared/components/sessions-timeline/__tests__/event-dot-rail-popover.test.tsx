import type { MergedTraceItem } from "@repo/api/src/types/branch-trace";
import { tooltipMockModule } from "@repo/app/test/mocks/tooltip";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TimelineEventDotRail } from "../event-dot-rail";

vi.mock("@repo/design-system/components/ui/tooltip", () => tooltipMockModule);

const GREEN_EVENT: MergedTraceItem = {
  type: "event",
  sessionId: "ses-1",
  t: "2024-01-01T10:00:00.000Z",
  dot: "g",
  text: "Merged PR #42",
};

describe("TimelineEventDotRail marker interactions", () => {
  it("renders each scrubbable dot as a button trigger with a tooltip detail", () => {
    render(
      <TimelineEventDotRail
        onScrub={() => undefined}
        traceItems={[GREEN_EVENT]}
      />
    );

    const dot = screen.getByRole("button", { name: "Merged PR #42" });
    expect(dot).toBeInTheDocument();

    expect(screen.getByText("Commits & PRs")).toBeInTheDocument();
    expect(screen.getByText("Merged PR #42")).toBeInTheDocument();
  });

  it("scrubs the playhead to the dot's timestamp on the same tap", () => {
    const onScrub = vi.fn();
    render(
      <TimelineEventDotRail onScrub={onScrub} traceItems={[GREEN_EVENT]} />
    );

    fireEvent.click(screen.getByRole("button", { name: "Merged PR #42" }));
    expect(onScrub).toHaveBeenCalledWith(GREEN_EVENT.t);
  });

  it("flashes and scrolls to the exact trace row when a row jump is available", () => {
    const onScrubRow = vi.fn();
    render(
      <TimelineEventDotRail
        onScrub={() => undefined}
        onScrubRow={onScrubRow}
        traceItems={[GREEN_EVENT]}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Merged PR #42" }));
    expect(onScrubRow).toHaveBeenCalledWith(0, true);
  });

  it("keeps a non-scrubbable dot a plain marker (no trigger)", () => {
    render(<TimelineEventDotRail traceItems={[GREEN_EVENT]} />);

    expect(
      screen.queryByRole("button", { name: "Merged PR #42" })
    ).not.toBeInTheDocument();
  });
});
