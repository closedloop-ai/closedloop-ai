import {
  BranchTraceCompletenessState,
  BranchTraceSessionHydrationState,
} from "@repo/api/src/types/branch-trace";
import {
  makeBranchDetail,
  makeBranchSession,
} from "@repo/app/branches/__tests__/branch-fixtures";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { BRANCH_TIMELINE_COST_FALLBACK_MARKER_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PrActivityTimeline } from "../pr-activity-timeline";
import { TIMELINE_UNAVAILABLE_VALUE } from "../pr-activity-timeline-evidence";

const RATIO_WITH_UNIT_RE = /\d LOC\/\$/;

function pricedDetail() {
  return makeBranchDetail({
    additions: 100,
    attributedCostUsd: 25,
    deletions: 0,
    estimatedCostUsd: 25,
    sessions: [
      makeBranchSession({
        sessionId: "s1",
        slug: "SES-1",
        startedAt: "2026-06-10T10:00:00.000Z",
        endedAt: "2026-06-10T11:00:00.000Z",
        estimatedCostUsd: 25,
        ownerUserName: "Cosimo",
      }),
    ],
  });
}

function strip(container: HTMLElement): HTMLElement {
  const stats = container.querySelector<HTMLElement>(".bq-stats");
  if (!stats) {
    throw new Error("timeline header stats did not render");
  }
  return stats;
}

describe("PrActivityTimeline header stats (ISS-12207)", () => {
  it("separates each value from its label and labels the duration for screen readers", () => {
    const { container } = render(
      <PrActivityTimeline
        detail={pricedDetail()}
        traceState={{
          aggregateCompleteness: {
            state: BranchTraceCompletenessState.Complete,
          },
          completeness: { state: BranchTraceCompletenessState.Complete },
          qualifyingSessionCount: 1,
          sessions: [
            {
              identity: {
                artifactId: "s1",
                name: "SES-1",
                navigableRef: "SES-1",
                slug: "SES-1",
              },
              state: BranchTraceSessionHydrationState.Loaded,
            },
          ],
        }}
      />
    );
    const stats = strip(container);

    expect(stats).toHaveTextContent("$25.00 cost");
    expect(stats.textContent).toMatch(RATIO_WITH_UNIT_RE);
    expect(stats.querySelector(".sr-only")).toHaveTextContent("Duration:");
    expect(stats.querySelector(".font-mono")).toBeNull();
  });

  it("drops the LOC/$ unit when the ratio reads Unavailable", () => {
    const { container } = render(
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({
          enabledFlags: [BRANCH_TIMELINE_COST_FALLBACK_MARKER_FEATURE_FLAG_KEY],
        })}
      >
        <PrActivityTimeline
          detail={makeBranchDetail({
            additions: 100,
            deletions: 0,
            estimatedCostUsd: null,
            sessions: [pricedDetail().sessions[0]],
          })}
          traceState={null}
        />
      </FeatureFlagAdapterProvider>
    );
    const stats = strip(container);

    expect(stats).toHaveTextContent("Unavailable cost");
    expect(stats).not.toHaveTextContent("LOC/$");
    expect(stats.querySelector(".sr-only")).toHaveTextContent("Duration:");
  });
  it("reads the owner legend tooltip as Unavailable when the headline cost is unavailable (ISS-14604)", () => {
    const { container } = render(
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({
          enabledFlags: [BRANCH_TIMELINE_COST_FALLBACK_MARKER_FEATURE_FLAG_KEY],
        })}
      >
        <PrActivityTimeline
          detail={makeBranchDetail({
            estimatedCostUsd: null,
            sessions: [pricedDetail().sessions[0]],
          })}
          traceState={null}
        />
      </FeatureFlagAdapterProvider>
    );
    const title = container.querySelector(".bq-lg")?.getAttribute("title");

    expect(strip(container)).toHaveTextContent("Unavailable cost");
    expect(title).toContain("Unavailable");
    expect(title).not.toContain("$0.00");
  });

  it("keeps the owner legend tooltip on the measured amount when cost is priced (ISS-14604)", () => {
    const { container } = render(
      <PrActivityTimeline detail={pricedDetail()} traceState={null} />
    );

    expect(container.querySelector(".bq-lg")?.getAttribute("title")).toContain(
      "$25.00"
    );
  });

  it("reads Unavailable for only the owner whose cost is unknown while the headline is a number (ISS-14604)", () => {
    const { container } = render(
      <PrActivityTimeline
        detail={makeBranchDetail({
          attributedCostUsd: 25,
          estimatedCostUsd: 25,
          sessions: [
            pricedDetail().sessions[0],
            makeBranchSession({
              sessionId: "s2",
              slug: "SES-2",
              startedAt: "2026-06-10T10:00:00.000Z",
              endedAt: "2026-06-10T11:00:00.000Z",
              estimatedCostUsd: null,
              evenSplitCostUsd: null,
              ownerUserName: "Tamsin",
            }),
          ],
        })}
        traceState={null}
      />
    );
    const titles = [...container.querySelectorAll(".bq-lg")].map((entry) =>
      entry.getAttribute("title")
    );

    expect(strip(container)).toHaveTextContent("$25.00 cost");
    expect(titles).toEqual([
      "Cosimo · $25.00",
      `Tamsin · ${TIMELINE_UNAVAILABLE_VALUE}`,
    ]);
  });
});
