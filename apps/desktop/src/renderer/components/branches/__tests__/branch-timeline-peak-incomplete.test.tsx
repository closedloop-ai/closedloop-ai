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
import { BranchTimelineMountHarness } from "@repo/app/branches/__tests__/branch-timeline-mount-harness";
import { BranchShellView } from "@repo/app/branches/components/branch-shell-view";
import type { BranchesDataSource } from "@repo/app/branches/data-source/branches-data-source";
import {
  formatTimelineEvidenceValue,
  TimelineTraceEvidence,
} from "@repo/app/shared/components/sessions-timeline/pr-activity-timeline-evidence";
import { timelinePeakBucketLabel } from "@repo/app/shared/components/timeline-peak-bucket-fact";
import { formatCostPrecise } from "@repo/app/shared/lib/format-utils";
import { TimelineScale } from "@repo/app/shared/lib/timeline-column-clock";
import { render, waitFor } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const originalTimezone = process.env.TZ;
const PEAK_LABEL = timelinePeakBucketLabel(TimelineScale.OneHour);
const LOADED_ID = "loaded-session";
const FAILED_ID = "failed-session";

beforeAll(() => {
  process.env.TZ = "UTC";
});

afterAll(() => {
  if (originalTimezone === undefined) {
    Reflect.deleteProperty(process.env, "TZ");
    return;
  }
  process.env.TZ = originalTimezone;
});

describe("desktop Branch timeline peak with a session that failed to hydrate", () => {
  it("marks the peak incomplete, as the adjacent duration is", async () => {
    const detail = makeBranchDetail({
      additions: 100,
      attributedCostUsd: 65,
      deletions: 0,
      estimatedCostUsd: 65,
      sessionIds: [LOADED_ID, FAILED_ID],
      sessions: [
        hourSession(LOADED_ID, "2026-06-10T10:00:00.000Z", 25),
        hourSession(FAILED_ID, "2026-06-13T10:00:00.000Z", 40),
      ],
    });
    const { container } = render(
      <BranchTimelineMountHarness dataSource={partialTraceSource}>
        <BranchShellView
          backHref="/branches"
          branchId={detail.id}
          detail={detail}
          isError={false}
          isLoading={false}
        />
      </BranchTimelineMountHarness>
    );

    await waitFor(() => {
      expect(peakFact(container).textContent).toBe(
        `${PEAK_LABEL} ${formatTimelineEvidenceValue(
          formatCostPrecise(25),
          TimelineTraceEvidence.Incomplete
        )}`
      );
    });
  });
});

function hourSession(sessionId: string, startedAt: string, costUsd: number) {
  return makeBranchSession({
    endedAt: new Date(Date.parse(startedAt) + 3_600_000).toISOString(),
    estimatedCostUsd: costUsd,
    ownerUserName: "Cosimo",
    sessionId,
    slug: sessionId,
    startedAt,
  });
}

const partialTrace: BranchTraceState & { items: [] } = {
  aggregateCompleteness: { state: BranchTraceCompletenessState.Incomplete },
  completeness: { state: BranchTraceCompletenessState.Incomplete },
  items: [],
  qualifyingSessionCount: 2,
  sessions: [
    {
      identity: {
        artifactId: LOADED_ID,
        name: null,
        navigableRef: LOADED_ID,
        slug: null,
      },
      state: BranchTraceSessionHydrationState.Loaded,
    },
    {
      identity: {
        artifactId: FAILED_ID,
        name: null,
        navigableRef: FAILED_ID,
        slug: null,
      },
      reason: BranchTraceUnavailableReason.Permission,
      state: BranchTraceSessionHydrationState.Unavailable,
    },
  ],
};

const partialTraceSource: BranchesDataSource = {
  scope: "branch-timeline-peak-incomplete",
  analytics: () => Promise.reject(new Error("analytics unused")),
  comments: () => Promise.reject(new Error("comments unused")),
  detail: () => Promise.reject(new Error("detail unused")),
  list: () => Promise.reject(new Error("list unused")),
  trace: () => Promise.resolve(partialTrace),
  usage: () => Promise.reject(new Error("usage unused")),
};

function peakFact(container: HTMLElement): HTMLElement {
  const fact = [
    ...container.querySelectorAll<HTMLElement>(".bq-stats span"),
  ].find((node) => node.textContent?.startsWith(PEAK_LABEL));
  if (!fact) {
    throw new Error("timeline header rendered no peak fact");
  }
  return fact;
}
