import { TraceScrollOutcome } from "@repo/app/agents/lib/trace-scroll-target";
import { getDotJumpRow } from "@repo/app/shared/components/session-trace/activity-dot-rendering";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { buildDotCells } from "../session-timeline-dot-cells";
import { SessionTimelineDotRail } from "../session-timeline-dot-rail";
import {
  createDotRailStageBuckets,
  createSessionTraceScenario,
} from "../session-trace-scenario-fixture";

const BUCKET_COUNT = 1;
const LIMIT_ROW = 1;
const FAIL_ROW = 2;

describe("dot cell ordering (ISS-8657)", () => {
  it("resolves a bucket's earlier limit ahead of its later failure", () => {
    const lane = troubleLane(createSessionTraceScenario());

    expect(lane[0]).toMatchObject({
      kind: "limit",
      label: "Rate limit reached",
      tl: LIMIT_ROW,
    });
    expect(getDotJumpRow(lane)).toBe(LIMIT_ROW);
  });

  it("resolves a bucket's earlier failure ahead of its later limit", () => {
    const lane = troubleLane(
      createSessionTraceScenario({
        failOffsetMs: 60_000,
        limitOffsetMs: 240_000,
      })
    );

    expect(lane[0]).toMatchObject({
      kind: "fail",
      label: "Ran 3 tools",
      tl: FAIL_ROW,
    });
    expect(getDotJumpRow(lane)).toBe(FAIL_ROW);
  });

  it.each([
    { expectedRow: LIMIT_ROW, first: "limit", overrides: {} },
    {
      expectedRow: FAIL_ROW,
      first: "fail",
      overrides: { failOffsetMs: 60_000, limitOffsetMs: 240_000 },
    },
  ])(
    "clicking the trouble dot jumps to the bucket's first event ($first first)",
    async ({ expectedRow, overrides }) => {
      const onJump = vi.fn();
      const scenario = createSessionTraceScenario(overrides);
      render(
        <SessionTimelineDotRail
          buckets={createDotRailStageBuckets(BUCKET_COUNT)}
          cells={buildDotCells(
            scenario.markers,
            scenario.limitDotEvents,
            BUCKET_COUNT
          )}
          disabled={false}
          hoverDot={null}
          onHoverDot={vi.fn()}
          onJump={onJump}
        />
      );

      await userEvent.click(
        screen.getByRole("button", { name: "Jump to Failures & limits" })
      );

      expect(onJump).toHaveBeenCalledWith(
        expectedRow,
        true,
        TraceScrollOutcome.Unresolvable
      );
    }
  );
});

function troubleLane(scenario: ReturnType<typeof createSessionTraceScenario>) {
  return buildDotCells(
    scenario.markers,
    scenario.limitDotEvents,
    BUCKET_COUNT
  )[0].r;
}
