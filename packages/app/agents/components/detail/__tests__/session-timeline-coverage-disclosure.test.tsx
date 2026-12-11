import { TranscriptAvailability } from "@repo/api/src/types/desktop-transcripts";
import { SessionEvidenceCoverage } from "@repo/api/src/types/session-evidence-coverage-constants";
import { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import { SESSION_TIMELINE_SYNTHESIZED_COST_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { TRACE_LATER_ACTIVITY_UNREAD_LEGEND } from "@repo/app/shared/lib/trace-truncation-copy";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TIMELINE_SYNTHESIZED_COST_LEGEND } from "../activity-bucket-rendering";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import { AgentSessionShellView } from "../agent-session-shell-view";
import {
  composeTimelineLegend,
  resolveTimelineCoverageLegend,
  resolveTimelineTruncatedTilingLegend,
  TIMELINE_EVIDENCE_COVERAGE_LEGEND,
} from "../session-timeline-coverage";
import { SESSION_TIMELINE_LEGEND_ID } from "../session-timeline-header";
import { withProviders } from "./agent-session-detail-view.test-helpers";

const ON = { bucketCount: 4, disclosureEnabled: true };

const ARCHIVE_CLAIM_PATTERN = /archiv/i;
const TRANSCRIPT_CLAIM_PATTERN = /transcript/i;

const DISCLOSES_BY_COVERAGE: Record<SessionEvidenceCoverage, boolean> = {
  [SessionEvidenceCoverage.MainReadable]: false,
  [SessionEvidenceCoverage.MetadataOnly]: true,
  [SessionEvidenceCoverage.NoEvidence]: false,
  [SessionEvidenceCoverage.NotApplicable]: false,
  [SessionEvidenceCoverage.Pending]: false,
};

function metadataOnlyWithReadableSubagent() {
  return createAgentSessionDetailFixture({
    evidenceCoverage: SessionEvidenceCoverage.MetadataOnly,
    transcripts: [
      {
        fileKey: "main",
        availability: TranscriptAvailability.PermanentlyUnavailable,
        uploadedAt: null,
        permanentFailureReason: TranscriptSkipReason.TooLarge,
      },
      {
        fileKey: "subagent:reviewer",
        availability: TranscriptAvailability.Available,
        uploadedAt: "2026-06-10T12:19:00.000Z",
        permanentFailureReason: null,
      },
    ],
  });
}

describe("session timeline coverage disclosure (ISS-7427 AC5)", () => {
  it("withdraws the strip's coverage claim when the main transcript is terminally absent", () => {
    expect(
      resolveTimelineCoverageLegend({
        ...ON,
        evidenceCoverage: SessionEvidenceCoverage.MetadataOnly,
      })
    ).toBe(TIMELINE_EVIDENCE_COVERAGE_LEGEND);
  });

  it("claims the bars' population, and hedges rather than asserts a shortfall", () => {
    expect(TIMELINE_EVIDENCE_COVERAGE_LEGEND).toBe(
      "Bars cover synced activity only, which may not span the whole session."
    );
  });

  it("never asserts an unestablished shortfall", () => {
    expect(TIMELINE_EVIDENCE_COVERAGE_LEGEND).not.toContain(
      "only, not the whole session"
    );
    expect(TIMELINE_EVIDENCE_COVERAGE_LEGEND).toContain("may not span");
  });

  it("speaks for the mixed cohort alone across every coverage state", () => {
    for (const [coverage, discloses] of Object.entries(DISCLOSES_BY_COVERAGE)) {
      expect({
        coverage,
        legend: resolveTimelineCoverageLegend({
          ...ON,
          evidenceCoverage: coverage as SessionEvidenceCoverage,
        }),
      }).toEqual({
        coverage,
        legend: discloses ? TIMELINE_EVIDENCE_COVERAGE_LEGEND : null,
      });
    }
  });

  it("stays silent when the server sent no classification", () => {
    expect(
      resolveTimelineCoverageLegend({ ...ON, evidenceCoverage: undefined })
    ).toBeNull();
  });

  it("stays silent when the strip drew no bars to qualify", () => {
    expect(
      resolveTimelineCoverageLegend({
        bucketCount: 0,
        disclosureEnabled: true,
        evidenceCoverage: SessionEvidenceCoverage.MetadataOnly,
      })
    ).toBeNull();
  });

  it("says nothing about archives that a readable sidechain would contradict", () => {
    const session = metadataOnlyWithReadableSubagent();

    render(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={session}
        />,
        []
      )
    );

    const legend = screen.getByText(TIMELINE_EVIDENCE_COVERAGE_LEGEND);
    expect(legend).toBeInTheDocument();
    expect(legend).not.toHaveTextContent(ARCHIVE_CLAIM_PATTERN);
    expect(legend).not.toHaveTextContent(TRANSCRIPT_CLAIM_PATTERN);
  });

  it("renders the caption under the timeline on the composed view", () => {
    render(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={createAgentSessionDetailFixture({
            evidenceCoverage: SessionEvidenceCoverage.MetadataOnly,
          })}
        />,
        []
      )
    );

    expect(
      screen.getByText(TIMELINE_EVIDENCE_COVERAGE_LEGEND)
    ).toBeInTheDocument();
  });

  it("renders no caption on the composed view when the archive is readable", () => {
    render(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={createAgentSessionDetailFixture({
            evidenceCoverage: SessionEvidenceCoverage.MainReadable,
          })}
        />,
        []
      )
    );

    expect(
      screen.queryByText(TIMELINE_EVIDENCE_COVERAGE_LEGEND)
    ).not.toBeInTheDocument();
  });

  it("describes the timeline region by the caption that qualifies it", () => {
    render(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={createAgentSessionDetailFixture({
            evidenceCoverage: SessionEvidenceCoverage.MetadataOnly,
          })}
        />,
        []
      )
    );

    const region = document.querySelector<HTMLElement>(
      `section[aria-describedby="${SESSION_TIMELINE_LEGEND_ID}"]`
    );
    expect(region).not.toBeNull();
    expect(
      document.getElementById(SESSION_TIMELINE_LEGEND_ID)
    ).toHaveTextContent(TIMELINE_EVIDENCE_COVERAGE_LEGEND);
  });

  it("leaves the region undescribed when no caption renders", () => {
    render(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={createAgentSessionDetailFixture({
            evidenceCoverage: SessionEvidenceCoverage.MainReadable,
          })}
        />,
        []
      )
    );

    expect(
      document.querySelector(
        `section[aria-describedby="${SESSION_TIMELINE_LEGEND_ID}"]`
      )
    ).toBeNull();
  });
});

describe("timeline legend composition (ISS-7427 AC5)", () => {
  it("returns a lone note verbatim, so the other gate's line is unchanged", () => {
    expect(
      composeTimelineLegend([TIMELINE_SYNTHESIZED_COST_LEGEND, null])
    ).toBe(TIMELINE_SYNTHESIZED_COST_LEGEND);
    expect(
      composeTimelineLegend([null, TIMELINE_EVIDENCE_COVERAGE_LEGEND])
    ).toBe(TIMELINE_EVIDENCE_COVERAGE_LEGEND);
  });

  it("has nothing to say when neither gate is live", () => {
    expect(composeTimelineLegend([null, null])).toBeNull();
  });

  it("joins both withdrawals into one line", () => {
    expect(
      composeTimelineLegend([
        TIMELINE_SYNTHESIZED_COST_LEGEND,
        TIMELINE_EVIDENCE_COVERAGE_LEGEND,
      ])
    ).toBe(
      `${TIMELINE_SYNTHESIZED_COST_LEGEND} · ${TIMELINE_EVIDENCE_COVERAGE_LEGEND}`
    );
  });

  it("renders both withdrawals in one element on the composed view", () => {
    render(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={createAgentSessionDetailFixture({
            evidenceCoverage: SessionEvidenceCoverage.MetadataOnly,
          })}
        />,
        [SESSION_TIMELINE_SYNTHESIZED_COST_FEATURE_FLAG_KEY]
      )
    );

    const legend = document.getElementById(SESSION_TIMELINE_LEGEND_ID);
    expect(legend).toHaveTextContent(TIMELINE_SYNTHESIZED_COST_LEGEND);
    expect(legend).toHaveTextContent(TIMELINE_EVIDENCE_COVERAGE_LEGEND);
  });
});

describe("timeline truncated-tiling legend (ISS-9858)", () => {
  it("speaks only for a read that hit the tiling ceiling", () => {
    expect(
      resolveTimelineTruncatedTilingLegend({
        bucketCount: 4,
        rowsTruncated: true,
      })
    ).toBe(TRACE_LATER_ACTIVITY_UNREAD_LEGEND);
    for (const rowsTruncated of [false, null, undefined] as const) {
      expect(
        resolveTimelineTruncatedTilingLegend({ bucketCount: 4, rowsTruncated })
      ).toBeNull();
    }
  });

  it("stays silent when the strip drew no bars to qualify", () => {
    expect(
      resolveTimelineTruncatedTilingLegend({
        bucketCount: 0,
        rowsTruncated: true,
      })
    ).toBeNull();
  });
});
