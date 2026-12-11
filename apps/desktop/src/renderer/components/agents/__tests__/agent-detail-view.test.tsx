import {
  type AgentComponentDetail,
  AgentComponentKind,
  ComponentResolvedState,
  Harness,
  SourceType,
} from "@repo/api/src/types/agent-component";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabled: () => true,
}));

let currentDetail: AgentComponentDetail;
vi.mock("@repo/app/agents/hooks/use-agent-component-detail", () => ({
  useAgentComponentDetail: () => ({
    data: currentDetail,
    isLoading: false,
    isError: false,
  }),
}));

vi.mock("@repo/app/agents/components/workspace/agent-detail", () => ({
  AgentDetail: ({
    headerAction,
    analytics,
    slug,
    backHref,
  }: {
    headerAction?: (c: AgentComponentDetail) => ReactNode;
    analytics?: (c: AgentComponentDetail) => ReactNode;
    slug: string;
    backHref: string;
  }) => (
    <div data-back-href={backHref} data-slug={slug} data-testid="agent-detail">
      {headerAction?.(currentDetail)}
      {analytics?.(currentDetail)}
    </div>
  ),
}));

vi.mock("../optimization-analytics-panel", () => ({
  OptimizationAnalyticsPanel: () => <div data-testid="opt-panel" />,
}));

vi.mock("../../../navigation/detail-title-context", () => ({
  usePublishDetailTitle: () => {},
}));

import { AgentDetailView } from "../agent-detail-view";

function makeDetail(
  overrides: Partial<AgentComponentDetail> = {}
): AgentComponentDetail {
  return {
    id: "uuid-1",
    slug: "skill::rtk",
    name: "RTK",
    kind: AgentComponentKind.Skill,
    sourceType: SourceType.Pack,
    source: "RTK",
    harness: Harness.Claude,
    invocations: 1,
    sessions: 1,
    locPerDollar: 1,
    trend: [],
    collaborators: [],
    computeTargetIds: [],
    firstSeenAt: "2026-01-01T00:00:00.000Z",
    lastSeenAt: "2026-06-01T00:00:00.000Z",
    properties: { path: "/skills/rtk.md" },
    prompt: null,
    versions: [],
    resolvedState: ComponentResolvedState.Unresolved,
    sessionsTab: [],
    sessionsTabTruncated: false,
    branchesTab: [],
    branchesTabTruncated: false,
    provenance: [],
    usageSessions: [],
    ...overrides,
  } as AgentComponentDetail;
}

beforeEach(() => {
  currentDetail = makeDetail();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AgentDetailView", () => {
  it("threads its backHref into the shared AgentDetail", () => {
    render(<AgentDetailView agentSlug="skill::rtk" backHref="#/agents" />);
    expect(
      screen.getByTestId("agent-detail").getAttribute("data-back-href")
    ).toBe("#/agents");
  });

  it("renders no header action for a pack-sourced component", () => {
    render(<AgentDetailView agentSlug="skill::rtk" backHref="#" />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
