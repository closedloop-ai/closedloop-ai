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
    analytics,
  }: {
    analytics?: (c: AgentComponentDetail) => ReactNode;
  }) => <div data-testid="agent-detail">{analytics?.(currentDetail)}</div>,
}));

vi.mock("../optimization-analytics-panel", () => ({
  OptimizationAnalyticsPanel: ({
    target,
  }: {
    target: { key: string; fingerprint?: string; shortFingerprint?: string };
  }) => (
    <div
      data-fingerprint={String(target.fingerprint)}
      data-key={target.key}
      data-short-fingerprint={String(target.shortFingerprint)}
      data-testid="opt-panel"
    />
  ),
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

describe("AgentDetailView — analytics key derivation (L58)", () => {
  it("uses the bare slug as the analytics key when it carries no kind:: separator", () => {
    currentDetail = makeDetail({ analyticsKey: undefined });
    render(<AgentDetailView agentSlug="rtk" backHref="#" />);

    expect(screen.getByTestId("opt-panel").dataset.key).toBe("rtk");
  });
});

describe("AgentDetailView — shortFingerprint badge (L167)", () => {
  it("carries no short fingerprint when the read was not content-scoped", () => {
    currentDetail = makeDetail({ analyticsFingerprint: undefined });
    render(<AgentDetailView agentSlug="skill::rtk" backHref="#" />);

    expect(screen.getByTestId("opt-panel").dataset.shortFingerprint).toBe(
      "undefined"
    );
  });

  it("badges the short fingerprint when the read was content-scoped", () => {
    currentDetail = makeDetail({
      analyticsFingerprint: "abc123full",
      fingerprint: "abc123",
    });
    render(<AgentDetailView agentSlug="skill::rtk" backHref="#" />);

    const panel = screen.getByTestId("opt-panel");
    expect(panel.dataset.fingerprint).toBe("abc123full");
    expect(panel.dataset.shortFingerprint).toBe("abc123");
  });
});
