import { SessionEvidenceCoverage } from "@repo/api/src/types/session-evidence-coverage-constants";
import { SESSION_TIMELINE_SYNTHESIZED_COST_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import {
  TRACE_LATER_ACTIVITY_UNREAD_LEGEND,
  TRACE_UNREAD_TAIL_LEGEND,
} from "@repo/app/shared/lib/trace-truncation-copy";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TIMELINE_SYNTHESIZED_COST_LEGEND } from "../activity-bucket-rendering";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import { AgentSessionShellView } from "../agent-session-shell-view";
import { TIMELINE_EVIDENCE_COVERAGE_LEGEND } from "../session-timeline-coverage";
import { SESSION_TIMELINE_LEGEND_ID } from "../session-timeline-header";
import { withProviders } from "./agent-session-detail-view.test-helpers";

const STRIP_EMPTY_STATE = "No activity recorded for this session.";
const REGION_DESCRIBED_SELECTOR = `section[aria-describedby="${SESSION_TIMELINE_LEGEND_ID}"]`;

function renderDetail(
  session: ReturnType<typeof createAgentSessionDetailFixture>,
  enabledFlags?: readonly string[]
) {
  return render(
    withProviders(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={session}
      />,
      enabledFlags
    )
  );
}

function readLegend(): string | null {
  return (
    document.getElementById(SESSION_TIMELINE_LEGEND_ID)?.textContent ?? null
  );
}

describe("session timeline tiling truncation (ISS-9858)", () => {
  for (const activitySegmentRowsTruncated of [
    undefined,
    false,
    null,
  ] as const) {
    it(`renders no legend when the flag is ${String(activitySegmentRowsTruncated)}`, () => {
      renderDetail(
        createAgentSessionDetailFixture({ activitySegmentRowsTruncated })
      );

      expect(readLegend()).toBeNull();
      expect(document.querySelector(REGION_DESCRIBED_SELECTOR)).toBeNull();
    });
  }

  it("says the timeline may end early when the tiling was served as a prefix", () => {
    renderDetail(
      createAgentSessionDetailFixture({ activitySegmentRowsTruncated: true })
    );

    expect(readLegend()).toBe(TRACE_LATER_ACTIVITY_UNREAD_LEGEND);
  });

  it("describes the region by the legend when only the tiling note renders", () => {
    renderDetail(
      createAgentSessionDetailFixture({ activitySegmentRowsTruncated: true })
    );

    expect(document.querySelector(REGION_DESCRIBED_SELECTOR)).not.toBeNull();
  });

  it("stays silent when the strip drew no bars, so two claims never sit on an absent element", () => {
    renderDetail(
      createAgentSessionDetailFixture({
        activityBuckets: [],
        activitySegmentRowsTruncated: true,
        events: [],
        turnItems: [],
      })
    );

    expect(screen.getByText(STRIP_EMPTY_STATE)).toBeInTheDocument();
    expect(readLegend()).toBeNull();
    expect(document.querySelector(REGION_DESCRIBED_SELECTOR)).toBeNull();
  });

  it("joins after the synthesized-cost legend when both are live", () => {
    renderDetail(
      createAgentSessionDetailFixture({ activitySegmentRowsTruncated: true }),
      [SESSION_TIMELINE_SYNTHESIZED_COST_FEATURE_FLAG_KEY]
    );

    expect(readLegend()).toBe(
      `${TIMELINE_SYNTHESIZED_COST_LEGEND} · ${TRACE_LATER_ACTIVITY_UNREAD_LEGEND}`
    );
    expect(document.querySelector(REGION_DESCRIBED_SELECTOR)).not.toBeNull();
  });

  it("leaves the region undescribed when only the synthesized-cost legend renders", () => {
    renderDetail(createAgentSessionDetailFixture(), [
      SESSION_TIMELINE_SYNTHESIZED_COST_FEATURE_FLAG_KEY,
    ]);

    expect(readLegend()).toBe(TIMELINE_SYNTHESIZED_COST_LEGEND);
    expect(document.querySelector(REGION_DESCRIBED_SELECTOR)).toBeNull();
  });

  it("joins after the coverage legend, and the region stays described", () => {
    renderDetail(
      createAgentSessionDetailFixture({
        activitySegmentRowsTruncated: true,
        evidenceCoverage: SessionEvidenceCoverage.MetadataOnly,
      }),
      []
    );

    expect(readLegend()).toBe(
      `${TIMELINE_EVIDENCE_COVERAGE_LEGEND} · ${TRACE_LATER_ACTIVITY_UNREAD_LEGEND}`
    );
    expect(document.querySelector(REGION_DESCRIBED_SELECTOR)).not.toBeNull();
  });

  it("renders beside the strip's own events caption when both reads were cut", () => {
    renderDetail(
      createAgentSessionDetailFixture({
        activitySegmentRowsTruncated: true,
        eventsTruncated: true,
      })
    );

    const stripCaption = document.querySelector(".sd3-actbar p");
    expect(stripCaption).toHaveTextContent(TRACE_UNREAD_TAIL_LEGEND);
    expect(stripCaption).not.toHaveTextContent(
      TRACE_LATER_ACTIVITY_UNREAD_LEGEND
    );
    expect(readLegend()).toBe(TRACE_LATER_ACTIVITY_UNREAD_LEGEND);
  });
});
