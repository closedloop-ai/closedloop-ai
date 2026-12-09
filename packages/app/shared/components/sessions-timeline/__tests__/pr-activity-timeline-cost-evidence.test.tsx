import {
  BranchTraceCompletenessState,
  BranchTraceSessionHydrationState,
  type BranchTraceState,
  BranchTraceUnavailableReason,
} from "@repo/api/src/types/branch-trace";
import {
  makeBranchDetail,
  makeBranchSession,
} from "@repo/app/branches/__tests__/branch-fixtures";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { BRANCH_TIMELINE_COST_FALLBACK_MARKER_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PrActivityTimeline } from "../pr-activity-timeline";
import {
  formatTimelineEvidenceValue,
  resolveTimelineCostEvidence,
  TimelineTraceEvidence,
} from "../pr-activity-timeline-evidence";
import { costStat } from "./pr-activity-timeline-header-stats.test-helpers";
import {
  renderTimelineCostEvidence,
  resolveCostEvidenceWithMarker,
} from "./timeline-cost-evidence.test-helpers";

const TIMING_UNAVAILABLE_RE = /Timing is unavailable for SES-2/;
const UNPRICED_BRANCH_RE = /no attributed cost of its own/;
const INCOMPLETE_EVIDENCE_RE = /trace evidence could not be loaded/;
const UNAVAILABLE_FIGURE = formatTimelineEvidenceValue(
  "",
  TimelineTraceEvidence.Unavailable
);
function loadedTraceState(artifactIds: readonly string[]): BranchTraceState {
  return {
    sessions: artifactIds.map((artifactId) => ({
      identity: {
        artifactId,
        name: artifactId,
        navigableRef: artifactId,
        slug: artifactId,
      },
      state: BranchTraceSessionHydrationState.Loaded,
    })),
    qualifyingSessionCount: artifactIds.length,
    completeness: { state: BranchTraceCompletenessState.Complete },
    aggregateCompleteness: { state: BranchTraceCompletenessState.Complete },
  };
}

function chartableSession(over: Partial<ReturnType<typeof makeBranchSession>>) {
  return makeBranchSession({
    startedAt: "2026-06-10T10:00:00.000Z",
    endedAt: "2026-06-10T11:00:00.000Z",
    estimatedCostUsd: 5,
    ownerUserName: "Cosimo",
    ...over,
  });
}

function legacyUnpricedBranchDetail() {
  return makeBranchDetail({
    additions: 100,
    deletions: 0,
    estimatedCostUsd: null,
    sessions: [chartableSession({ sessionId: "s1", slug: "SES-1" })],
  });
}

function mixedTraceState(): BranchTraceState {
  return {
    sessions: [
      {
        identity: {
          artifactId: "s1",
          name: "Loaded Session",
          navigableRef: "SES-1",
          slug: "SES-1",
        },
        state: BranchTraceSessionHydrationState.Loaded,
      },
      {
        identity: {
          artifactId: "s2",
          name: "Unavailable Session",
          navigableRef: "SES-2",
          slug: "SES-2",
        },
        reason: BranchTraceUnavailableReason.Permission,
        state: BranchTraceSessionHydrationState.Unavailable,
      },
    ],
    qualifyingSessionCount: 2,
    completeness: { state: BranchTraceCompletenessState.Incomplete },
    aggregateCompleteness: { state: BranchTraceCompletenessState.Incomplete },
  };
}

function unstampedOnlyLoadedTraceState(): BranchTraceState {
  return {
    sessions: [
      {
        identity: {
          artifactId: "s1",
          name: "Stamped Session",
          navigableRef: "SES-1",
          slug: "SES-1",
        },
        reason: BranchTraceUnavailableReason.Permission,
        state: BranchTraceSessionHydrationState.Unavailable,
      },
      {
        identity: {
          artifactId: "s2",
          name: "Unstamped Session",
          navigableRef: "SES-2",
          slug: "SES-2",
        },
        state: BranchTraceSessionHydrationState.Loaded,
      },
    ],
    qualifyingSessionCount: 2,
    completeness: { state: BranchTraceCompletenessState.Incomplete },
    aggregateCompleteness: { state: BranchTraceCompletenessState.Incomplete },
  };
}

function allSessionsLoadedTruncatedTraceState(): BranchTraceState {
  return {
    sessions: ["s1", "s2"].map((artifactId) => ({
      identity: {
        artifactId,
        name: artifactId,
        navigableRef: artifactId,
        slug: artifactId,
      },
      state: BranchTraceSessionHydrationState.Loaded,
    })),
    qualifyingSessionCount: 2,
    completeness: {
      eventsTruncated: true,
      state: BranchTraceCompletenessState.Incomplete,
    },
    aggregateCompleteness: {
      eventsTruncated: true,
      state: BranchTraceCompletenessState.Incomplete,
    },
  };
}

function mixedEvidenceDetail() {
  return makeBranchDetail({
    additions: 20,
    attributedCostUsd: 5,
    deletions: 0,
    estimatedCostUsd: 10,
    sessions: [
      chartableSession({
        sessionId: "s1",
        slug: "SES-1",
        estimatedCostUsd: 4,
        evenSplitCostUsd: 2,
      }),
      chartableSession({
        sessionId: "s2",
        slug: "SES-2",
        startedAt: "2026-06-10T12:00:00.000Z",
        endedAt: "2026-06-10T13:00:00.000Z",
        estimatedCostUsd: 6,
        evenSplitCostUsd: 3,
      }),
    ],
  });
}

function unpricedSessionLegacyBranchDetail() {
  return makeBranchDetail({
    additions: 100,
    deletions: 0,
    estimatedCostUsd: null,
    sessions: [
      chartableSession({
        sessionId: "s1",
        slug: "SES-1",
        estimatedCostUsd: null,
      }),
    ],
  });
}

function zeroCostSessionLegacyBranchDetail() {
  return makeBranchDetail({
    additions: 100,
    deletions: 0,
    estimatedCostUsd: null,
    sessions: [
      chartableSession({
        sessionId: "s1",
        slug: "SES-1",
        estimatedCostUsd: 0,
      }),
    ],
  });
}

function mixedZeroAndUnpricedSessionLegacyBranchDetail() {
  return makeBranchDetail({
    additions: 100,
    deletions: 0,
    estimatedCostUsd: null,
    sessions: [
      chartableSession({
        sessionId: "s1",
        slug: "SES-1",
        estimatedCostUsd: 0,
      }),
      chartableSession({
        sessionId: "s2",
        slug: "SES-2",
        estimatedCostUsd: null,
      }),
    ],
  });
}

function unresolvableCostDetail() {
  return makeBranchDetail({
    additions: 100,
    attributedCostUsd: null,
    deletions: 0,
    estimatedCostUsd: null,
    sessions: [
      chartableSession({
        sessionId: "s1",
        slug: "SES-1",
        estimatedCostUsd: null,
      }),
    ],
  });
}

function pricedBranchDetail() {
  return makeBranchDetail({
    additions: 100,
    deletions: 0,
    estimatedCostUsd: 5,
    attributedCostUsd: 5,
    sessions: [chartableSession({ sessionId: "s1", slug: "SES-1" })],
  });
}

function mixedStampedBranchDetail() {
  return makeBranchDetail({
    additions: 100,
    attributedCostUsd: 15,
    deletions: 0,
    estimatedCostUsd: 20,
    sessions: [
      chartableSession({
        sessionId: "s1",
        slug: "SES-1",
        estimatedCostUsd: 10,
        evenSplitCostUsd: 10,
      }),
      chartableSession({
        sessionId: "s2",
        slug: "SES-2",
        estimatedCostUsd: 10,
        ownerUserName: "Tamsin",
      }),
    ],
  });
}

function timingIncompleteDetail() {
  return makeBranchDetail({
    additions: 100,
    deletions: 0,
    estimatedCostUsd: 12,
    attributedCostUsd: 12,
    sessions: [
      chartableSession({ sessionId: "s1", slug: "SES-1" }),
      chartableSession({
        sessionId: "s2",
        slug: "SES-2",
        startedAt: "2026-06-10T12:00:00.000Z",
        endedAt: "2026-06-10T12:00:00.000Z",
        estimatedCostUsd: 7,
        ownerUserName: "Tamsin",
      }),
    ],
  });
}

function renderTimeline({
  detail,
  traceState,
  markerEnabled,
}: {
  detail: ReturnType<typeof makeBranchDetail>;
  traceState: BranchTraceState | null;
  markerEnabled: boolean;
}) {
  return render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({
        enabledFlags: markerEnabled
          ? [BRANCH_TIMELINE_COST_FALLBACK_MARKER_FEATURE_FLAG_KEY]
          : [],
      })}
    >
      <PrActivityTimeline detail={detail} traceState={traceState} />
    </FeatureFlagAdapterProvider>
  );
}

describe("useTimelineCostEvidence rendered detail", () => {
  it("keeps all-unpriced loaded Session evidence at the legacy zero without the gated rewrite", () => {
    const { renderedDetail } = renderTimelineCostEvidence(
      unpricedSessionLegacyBranchDetail(),
      loadedTraceState(["s1"]),
      false
    );

    expect(renderedDetail.estimatedCostUsd).toBe(0);
  });

  it("keeps all-unpriced loaded Session evidence unavailable with the gated rewrite", () => {
    const { renderedDetail } = renderTimelineCostEvidence(
      unpricedSessionLegacyBranchDetail(),
      loadedTraceState(["s1"]),
      true
    );

    expect(renderedDetail.estimatedCostUsd).toBeNull();
  });

  it.each([false, true])(
    "keeps known zero loaded Session evidence distinct from unavailable (marker %s)",
    (markerEnabled) => {
      const { renderedDetail } = renderTimelineCostEvidence(
        zeroCostSessionLegacyBranchDetail(),
        loadedTraceState(["s1"]),
        markerEnabled
      );

      expect(renderedDetail.estimatedCostUsd).toBe(0);
    }
  );

  it("keeps mixed zero and unpriced loaded Session evidence at the legacy zero without the gated rewrite", () => {
    const { renderedDetail } = renderTimelineCostEvidence(
      mixedZeroAndUnpricedSessionLegacyBranchDetail(),
      loadedTraceState(["s1", "s2"]),
      false
    );

    expect(renderedDetail.estimatedCostUsd).toBe(0);
  });

  it("keeps mixed zero and unpriced loaded Session evidence unavailable with the gated rewrite", () => {
    const { renderedDetail } = renderTimelineCostEvidence(
      mixedZeroAndUnpricedSessionLegacyBranchDetail(),
      loadedTraceState(["s1", "s2"]),
      true
    );

    expect(renderedDetail.estimatedCostUsd).toBeNull();
  });
});

describe("useTimelineCostEvidence charted fallback", () => {
  const fallbackInput = {
    authoritativeCostUsd: null,
    chartableCostUsd: 5,
    sourceCostUnpriced: true,
    timingIncomplete: false,
    traceEvidence: TimelineTraceEvidence.Complete,
  };

  it("drops the charted subtotal for an unknown loaded cost with the marker on", () => {
    const { resolveCostEvidence } = renderTimelineCostEvidence(
      unpricedSessionLegacyBranchDetail(),
      loadedTraceState(["s1"]),
      true
    );

    expect(
      resolveCostEvidence({ ...fallbackInput, showBranchContext: true }).value
    ).toBeNull();
  });

  it("keeps the shipped charted fallback on the Branch timeline with the marker off", () => {
    const { resolveCostEvidence } = renderTimelineCostEvidence(
      makeBranchDetail({ estimatedCostUsd: null }),
      null,
      false
    );

    expect(
      resolveCostEvidence({ ...fallbackInput, showBranchContext: true }).value
    ).toBe(5);
  });

  it("drops the charted subtotal off the Branch timeline with the marker off", () => {
    const { resolveCostEvidence } = renderTimelineCostEvidence(
      makeBranchDetail({ estimatedCostUsd: null }),
      null,
      false
    );

    expect(
      resolveCostEvidence({ ...fallbackInput, showBranchContext: false }).value
    ).toBeNull();
  });
});

describe("timeline cost evidence predicate, gate closed and open", () => {
  it("returns the authoritative total and marks nothing", () => {
    expect(
      resolveCostEvidenceWithMarker(true, {
        authoritativeCostUsd: 9,
        chartableCostUsd: 5,
        sourceCostUnpriced: false,
        timingIncomplete: false,
        traceEvidence: TimelineTraceEvidence.Complete,
      })
    ).toEqual({
      value: 9,
      evidenceMissing: false,
      incomplete: false,
      incompleteTraceEvidence: false,
      unpricedBranchFallback: false,
    });
  });

  it("falls back to the chartable subtotal when timing is incomplete", () => {
    expect(
      resolveTimelineCostEvidence({
        authoritativeCostUsd: 9,
        chartableCostUsd: 5,
        sourceCostUnpriced: false,
        timingIncomplete: true,
        traceEvidence: TimelineTraceEvidence.Complete,
      })
    ).toEqual({
      value: 5,
      evidenceMissing: false,
      incomplete: true,
      incompleteTraceEvidence: false,
      unpricedBranchFallback: false,
    });
  });

  it("falls back \u2014 and says so \u2014 when there is no authoritative total", () => {
    expect(
      resolveCostEvidenceWithMarker(true, {
        authoritativeCostUsd: null,
        chartableCostUsd: 5,
        sourceCostUnpriced: true,
        timingIncomplete: false,
        traceEvidence: TimelineTraceEvidence.Complete,
      })
    ).toEqual({
      value: 5,
      evidenceMissing: false,
      incomplete: true,
      incompleteTraceEvidence: false,
      unpricedBranchFallback: true,
    });
  });

  it("says so from source absence even when the figure was rewritten to a number", () => {
    expect(
      resolveCostEvidenceWithMarker(true, {
        authoritativeCostUsd: 5,
        chartableCostUsd: 5,
        sourceCostUnpriced: true,
        timingIncomplete: false,
        traceEvidence: TimelineTraceEvidence.Complete,
      })
    ).toEqual({
      value: 5,
      evidenceMissing: false,
      incomplete: true,
      incompleteTraceEvidence: false,
      unpricedBranchFallback: true,
    });
  });

  it("carries aggregate trace incompleteness as its own disclosed reason", () => {
    expect(
      resolveCostEvidenceWithMarker(true, {
        authoritativeCostUsd: 2,
        chartableCostUsd: 2,
        sourceCostUnpriced: false,
        timingIncomplete: false,
        traceEvidence: TimelineTraceEvidence.Incomplete,
      })
    ).toEqual({
      value: 2,
      evidenceMissing: false,
      incomplete: true,
      incompleteTraceEvidence: true,
      unpricedBranchFallback: false,
    });
  });

  it("still falls back with the gate closed, but marks nothing", () => {
    expect(
      resolveCostEvidenceWithMarker(false, {
        authoritativeCostUsd: null,
        chartableCostUsd: 5,
        sourceCostUnpriced: true,
        timingIncomplete: false,
        traceEvidence: TimelineTraceEvidence.Incomplete,
      })
    ).toEqual({
      value: 5,
      evidenceMissing: false,
      incomplete: false,
      incompleteTraceEvidence: false,
      unpricedBranchFallback: false,
    });
  });

  it("does not let the new unpriced-source reason pick the figure while the gate is closed", () => {
    expect(
      resolveCostEvidenceWithMarker(false, {
        authoritativeCostUsd: 0,
        chartableCostUsd: null,
        sourceCostUnpriced: true,
        timingIncomplete: false,
        traceEvidence: TimelineTraceEvidence.Complete,
      })
    ).toEqual({
      value: 0,
      evidenceMissing: false,
      incomplete: false,
      incompleteTraceEvidence: false,
      unpricedBranchFallback: false,
    });
  });

  it("lets that reason pick the figure once the gate is open", () => {
    expect(
      resolveCostEvidenceWithMarker(true, {
        authoritativeCostUsd: 0,
        chartableCostUsd: null,
        sourceCostUnpriced: true,
        timingIncomplete: false,
        traceEvidence: TimelineTraceEvidence.Complete,
      })
    ).toEqual({
      value: null,
      evidenceMissing: false,
      incomplete: false,
      incompleteTraceEvidence: false,
      unpricedBranchFallback: false,
    });
  });

  it("keeps the timing marker when the gate is closed", () => {
    expect(
      resolveCostEvidenceWithMarker(false, {
        authoritativeCostUsd: null,
        chartableCostUsd: 5,
        sourceCostUnpriced: true,
        timingIncomplete: true,
        traceEvidence: TimelineTraceEvidence.Complete,
      })
    ).toEqual({
      value: 5,
      evidenceMissing: false,
      incomplete: true,
      incompleteTraceEvidence: false,
      unpricedBranchFallback: false,
    });
  });

  it("keeps a trace that never arrived distinct from a confirmed-complete one", () => {
    expect(
      resolveCostEvidenceWithMarker(true, {
        authoritativeCostUsd: 9,
        chartableCostUsd: 5,
        sourceCostUnpriced: false,
        timingIncomplete: false,
        traceEvidence: TimelineTraceEvidence.Missing,
      })
    ).toEqual({
      value: 9,
      evidenceMissing: true,
      incomplete: false,
      incompleteTraceEvidence: false,
      unpricedBranchFallback: false,
    });
  });

  it("does not collapse absent evidence into a true zero", () => {
    expect(
      resolveCostEvidenceWithMarker(true, {
        authoritativeCostUsd: 0,
        chartableCostUsd: 0,
        sourceCostUnpriced: false,
        timingIncomplete: false,
        traceEvidence: TimelineTraceEvidence.Missing,
      })
    ).toEqual({
      value: 0,
      evidenceMissing: true,
      incomplete: false,
      incompleteTraceEvidence: false,
      unpricedBranchFallback: false,
    });
  });

  it("leaves the absent-evidence case untouched while the gate is closed", () => {
    expect(
      resolveCostEvidenceWithMarker(false, {
        authoritativeCostUsd: null,
        chartableCostUsd: 5,
        sourceCostUnpriced: true,
        timingIncomplete: false,
        traceEvidence: TimelineTraceEvidence.Missing,
      })
    ).toEqual({
      value: 5,
      evidenceMissing: false,
      incomplete: false,
      incompleteTraceEvidence: false,
      unpricedBranchFallback: false,
    });
  });

  it("reports the unresolvable case with no value and no fallback claim", () => {
    expect(
      resolveCostEvidenceWithMarker(true, {
        authoritativeCostUsd: null,
        chartableCostUsd: null,
        sourceCostUnpriced: true,
        timingIncomplete: false,
        traceEvidence: TimelineTraceEvidence.Complete,
      })
    ).toEqual({
      value: null,
      evidenceMissing: false,
      incomplete: false,
      incompleteTraceEvidence: false,
      unpricedBranchFallback: false,
    });
  });
});

describe("PrActivityTimeline headline cost (ISS-5951)", () => {
  it("reads the figures as unavailable when no trace evidence arrived", () => {
    renderTimeline({
      detail: legacyUnpricedBranchDetail(),
      traceState: null,
      markerEnabled: true,
    });

    expect(screen.getAllByText("Unavailable")).toHaveLength(3);
    expect(
      screen.queryByText("$5.00", { exact: true })
    ).not.toBeInTheDocument();
    expect(screen.queryByText("$5.00*")).not.toBeInTheDocument();
    expect(screen.queryByText(UNPRICED_BRANCH_RE)).not.toBeInTheDocument();
  });

  it("leaves those same figures exactly as they were while the gate is closed", () => {
    renderTimeline({
      detail: legacyUnpricedBranchDetail(),
      traceState: null,
      markerEnabled: false,
    });

    expect(
      within(costStat()).getByText("$5.00", { exact: true })
    ).toBeInTheDocument();
    expect(screen.queryByText("$5.00*")).not.toBeInTheDocument();
    expect(screen.queryByText(UNAVAILABLE_FIGURE)).not.toBeInTheDocument();
    expect(screen.queryByText(UNPRICED_BRANCH_RE)).not.toBeInTheDocument();
    expect(screen.queryByText(TIMING_UNAVAILABLE_RE)).not.toBeInTheDocument();
  });

  it("does not mark the authoritative figure when nothing fell back", () => {
    renderTimeline({
      detail: pricedBranchDetail(),
      traceState: loadedTraceState(["s1"]),
      markerEnabled: true,
    });

    expect(
      within(costStat()).getByText("$5.00", { exact: true })
    ).toBeInTheDocument();
    expect(screen.queryByText("$5.00*")).not.toBeInTheDocument();
  });

  it("keeps a complete trace reconciled to the authoritative Branch cost when stamped and unstamped rows mix", () => {
    renderTimeline({
      detail: mixedStampedBranchDetail(),
      traceState: loadedTraceState(["s1", "s2"]),
      markerEnabled: true,
    });

    expect(
      within(costStat()).getByText("$15.00", { exact: true })
    ).toBeInTheDocument();
    expect(
      screen.queryByText("$20.00", { exact: true })
    ).not.toBeInTheDocument();
    expect(screen.getByTitle("Cosimo · $10.00")).toBeInTheDocument();
    expect(screen.getByTitle("Tamsin · $5.00")).toBeInTheDocument();
    expect(screen.queryByTitle("Tamsin · $10.00")).not.toBeInTheDocument();
  });

  it("uses the full source residual scale when only the unstamped row loaded", () => {
    renderTimeline({
      detail: mixedStampedBranchDetail(),
      traceState: unstampedOnlyLoadedTraceState(),
      markerEnabled: true,
    });

    expect(within(costStat()).getByText("$5.00*")).toHaveAccessibleDescription(
      INCOMPLETE_EVIDENCE_RE
    );
    expect(screen.queryByText("$10.00*")).not.toBeInTheDocument();
    expect(screen.queryByTitle("Cosimo · $10.00")).not.toBeInTheDocument();
    expect(screen.getByTitle("Tamsin · $5.00")).toBeInTheDocument();
    expect(screen.queryByTitle("Tamsin · $10.00")).not.toBeInTheDocument();
  });

  it("keeps the Branch cost authoritative when every session loaded but trace events were truncated", () => {
    renderTimeline({
      detail: mixedStampedBranchDetail(),
      traceState: allSessionsLoadedTruncatedTraceState(),
      markerEnabled: true,
    });

    expect(within(costStat()).getByText("$15.00*")).toHaveAccessibleDescription(
      INCOMPLETE_EVIDENCE_RE
    );
    expect(
      screen.queryByText("$17.50*", { exact: true })
    ).not.toBeInTheDocument();
    expect(screen.getByTitle("Cosimo · $10.00")).toBeInTheDocument();
    expect(screen.getByTitle("Tamsin · $5.00")).toBeInTheDocument();
    expect(screen.queryByTitle("Tamsin · $7.50")).not.toBeInTheDocument();
  });

  it("keeps marking — and disclosing — the timing-incomplete fallback under both gate states", () => {
    for (const markerEnabled of [false, true]) {
      const { unmount } = renderTimeline({
        detail: timingIncompleteDetail(),
        traceState: loadedTraceState(["s1", "s2"]),
        markerEnabled,
      });

      expect(
        within(costStat()).getByText("$5.00*")
      ).toHaveAccessibleDescription(TIMING_UNAVAILABLE_RE);
      unmount();
    }
  });

  it("keeps the fallback marker when a loaded trace rewrites the Branch's absent total", () => {
    renderTimeline({
      detail: legacyUnpricedBranchDetail(),
      traceState: loadedTraceState(["s1"]),
      markerEnabled: true,
    });

    expect(within(costStat()).getByText("$5.00*")).toHaveAccessibleDescription(
      UNPRICED_BRANCH_RE
    );
    expect(screen.getByText(UNPRICED_BRANCH_RE)).toBeInTheDocument();
    expect(screen.getByText("20*")).toHaveAccessibleDescription(
      UNPRICED_BRANCH_RE
    );
  });

  it("keeps that transition unmarked while the gate is closed", () => {
    renderTimeline({
      detail: legacyUnpricedBranchDetail(),
      traceState: loadedTraceState(["s1"]),
      markerEnabled: false,
    });

    expect(
      within(costStat()).getByText("$5.00", { exact: true })
    ).toBeInTheDocument();
    expect(screen.queryByText("$5.00*")).not.toBeInTheDocument();
    expect(screen.queryByText(UNPRICED_BRANCH_RE)).not.toBeInTheDocument();
    expect(screen.getByText("20", { exact: true })).toBeInTheDocument();
    expect(screen.queryByText("20*")).not.toBeInTheDocument();
  });

  it("leaves all-unpriced loaded Sessions on the legacy zero while the gate is closed", () => {
    renderTimeline({
      detail: unpricedSessionLegacyBranchDetail(),
      traceState: loadedTraceState(["s1"]),
      markerEnabled: false,
    });

    expect(screen.getByText("$0.00", { exact: true })).toBeInTheDocument();
    expect(screen.queryByText("$0.00*")).not.toBeInTheDocument();
    expect(screen.queryByText(UNAVAILABLE_FIGURE)).not.toBeInTheDocument();
    expect(screen.queryByText(UNPRICED_BRANCH_RE)).not.toBeInTheDocument();
  });

  it("still renders known zero loaded Session cost as zero once the gate is open", () => {
    renderTimeline({
      detail: zeroCostSessionLegacyBranchDetail(),
      traceState: loadedTraceState(["s1"]),
      markerEnabled: true,
    });

    expect(within(costStat()).getByText("$0.00*")).toHaveAccessibleDescription(
      UNPRICED_BRANCH_RE
    );
    expect(screen.queryByText(UNAVAILABLE_FIGURE)).not.toBeInTheDocument();
  });

  it("keeps mixed zero and unpriced loaded Sessions unavailable once the gate is open", () => {
    renderTimeline({
      detail: mixedZeroAndUnpricedSessionLegacyBranchDetail(),
      traceState: loadedTraceState(["s1", "s2"]),
      markerEnabled: true,
    });

    expect(
      screen.queryByText("$0.00", { exact: true })
    ).not.toBeInTheDocument();
    expect(screen.getByText("Unavailable")).toBeInTheDocument();
    expect(screen.queryByText(UNPRICED_BRANCH_RE)).not.toBeInTheDocument();
  });

  it("keeps that fixture unavailable once the gate is open", () => {
    renderTimeline({
      detail: unpricedSessionLegacyBranchDetail(),
      traceState: loadedTraceState(["s1"]),
      markerEnabled: true,
    });

    expect(
      screen.queryByText("$0.00", { exact: true })
    ).not.toBeInTheDocument();
    expect(screen.getByText("Unavailable")).toBeInTheDocument();
    expect(screen.queryByText(UNPRICED_BRANCH_RE)).not.toBeInTheDocument();
  });

  it("resolves the marker aggregate trace incompleteness puts on the figure", () => {
    renderTimeline({
      detail: mixedEvidenceDetail(),
      traceState: mixedTraceState(),
      markerEnabled: true,
    });

    const cost = within(costStat()).getByText("$2.00*");
    expect(cost).toHaveAccessibleDescription(INCOMPLETE_EVIDENCE_RE);
    const describedBy = cost.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy ?? "")).toBeInTheDocument();
  });

  it("resolves that same marker on every other figure it lands on", () => {
    renderTimeline({
      detail: mixedEvidenceDetail(),
      traceState: mixedTraceState(),
      markerEnabled: true,
    });

    expect(screen.getByText("10*")).toHaveAccessibleDescription(
      INCOMPLETE_EVIDENCE_RE
    );
    expect(screen.getByText("60m 0s*")).toHaveAccessibleDescription(
      INCOMPLETE_EVIDENCE_RE
    );
  });

  it("leaves the aggregate marker exactly as it was while the gate is closed", () => {
    renderTimeline({
      detail: mixedEvidenceDetail(),
      traceState: mixedTraceState(),
      markerEnabled: false,
    });

    expect(within(costStat()).getByText("$2.00*")).toHaveAccessibleDescription(
      ""
    );
    expect(screen.queryByText(INCOMPLETE_EVIDENCE_RE)).not.toBeInTheDocument();
  });

  it("does not claim the figure is the charted spend when no cost resolved", () => {
    renderTimeline({
      detail: unresolvableCostDetail(),
      traceState: loadedTraceState(["s1"]),
      markerEnabled: true,
    });

    expect(screen.getByText("Unavailable")).toBeInTheDocument();
    expect(screen.queryByText(UNPRICED_BRANCH_RE)).not.toBeInTheDocument();
  });

  it("renders the figure the single predicate selected, never the other candidate", () => {
    renderTimeline({
      detail: timingIncompleteDetail(),
      traceState: loadedTraceState(["s1", "s2"]),
      markerEnabled: true,
    });

    expect(within(costStat()).getByText("$5.00*")).toBeInTheDocument();
    expect(screen.queryByText("$12.00*")).not.toBeInTheDocument();
    expect(screen.queryByText("$12.00")).not.toBeInTheDocument();
  });
});
