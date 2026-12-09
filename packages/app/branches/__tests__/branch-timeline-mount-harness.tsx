import "../../../typescript-config/vitest-jsdom-setup";
import type { BranchPageDetail } from "@repo/api/src/types/branch";
import {
  BranchTraceCompletenessState,
  BranchTraceSessionHydrationState,
} from "@repo/api/src/types/branch-trace";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { fireEvent, screen } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { AppCoreStoryProviders } from "../../shared/storybook/decorators";
import type { BranchesDataSource } from "../data-source/branches-data-source";
import { BranchesDataSourceProvider } from "../data-source/provider";
import { makeBranchDetail, makeBranchSession } from "./branch-fixtures";

export function BranchTimelineMountHarness({
  children,
  dataSource = loadedTraceBranchesSource,
}: {
  children: ReactNode;
  dataSource?: BranchesDataSource;
}) {
  const [navigation] = useState(() =>
    createMemoryNavigation({
      initialPath: `/branches/timeline?tab=${ArtifactDetailTab.Sessions}`,
    })
  );
  return (
    <AppCoreStoryProviders navigationAdapter={navigation.adapter}>
      <BranchesDataSourceProvider dataSource={dataSource}>
        {children}
      </BranchesDataSourceProvider>
    </AppCoreStoryProviders>
  );
}

const loadedTraceBranchesSource: BranchesDataSource = {
  scope: "branch-timeline-mount-harness",
  analytics: () => Promise.reject(new Error("analytics unused")),
  comments: () => Promise.reject(new Error("comments unused")),
  detail: () => Promise.reject(new Error("detail unused")),
  list: () => Promise.reject(new Error("list unused")),
  trace: (id: string) =>
    Promise.resolve({
      aggregateCompleteness: { state: BranchTraceCompletenessState.Complete },
      completeness: { state: BranchTraceCompletenessState.Complete },
      items: [],
      qualifyingSessionCount: 1,
      sessions: [
        {
          identity: {
            artifactId: CANONICAL_GRID_SESSION_ID,
            name: null,
            navigableRef: id,
            slug: null,
          },
          state: BranchTraceSessionHydrationState.Loaded,
        },
      ],
    }),
  usage: () => Promise.reject(new Error("usage unused")),
};

export const CANONICAL_GRID_TIMEZONE = "Asia/Kolkata";

export const TWELVE_HOUR_SCALE_CONTROL_LABEL = "12h timeline scale";
export const LOCAL_HALF_DAY_CLOCK_LABELS: readonly string[] = ["12am", "12pm"];

export const CANONICAL_GRID_SESSION_ID = "canonical-grid";

export function makeCanonicalGridBranchDetail(): BranchPageDetail {
  return makeBranchDetail({
    estimatedCostUsd: 120,
    lastActivityAt: "2026-06-06T00:00:00.000Z",
    sessionIds: [CANONICAL_GRID_SESSION_ID],
    sessions: [
      makeBranchSession({
        endedAt: "2026-06-06T00:00:00.000Z",
        estimatedCostUsd: 120,
        ownerUserId: "u1",
        ownerUserName: "Cosimo",
        sessionId: CANONICAL_GRID_SESSION_ID,
        startedAt: "2026-06-01T00:00:00.000Z",
      }),
    ],
  });
}

export async function selectTwelveHourScale(): Promise<void> {
  fireEvent.click(
    await screen.findByLabelText(TWELVE_HOUR_SCALE_CONTROL_LABEL)
  );
}

export function timelineBarClockLabels(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll(".bq-bar"))
    .map((bar) => bar.getAttribute("aria-label") ?? "")
    .filter((label) => label.length > 0)
    .map((label) => (label.split(" · ")[0] ?? "").split(" ").at(-1) ?? "");
}
