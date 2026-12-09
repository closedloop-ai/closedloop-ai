import {
  type AgentComponentDetail,
  AgentComponentKind,
  ComponentResolvedState,
  type ComponentVersion,
  Harness,
  SourceType,
} from "@repo/api/src/types/agent-component";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import type { AgentComponentsDataSource } from "../../../data-source/agent-components-data-source";
import { AgentComponentsDataSourceProvider } from "../../../data-source/provider";
import { AgentDetail } from "../agent-detail";

const TRUNCATION_CAPTION = /revision history is partial/i;

function revision(index: number, isCurrent: boolean): ComponentVersion {
  return {
    hash: `hash000${index}`,
    source: "",
    format: "md",
    createdAt: "2026-06-01T00:00:00.000Z",
    isCurrent,
    content: `Revision ${index} body.`,
  };
}

function makeDetail(
  overrides: Partial<AgentComponentDetail> = {}
): AgentComponentDetail {
  return {
    id: "uuid-detail-trunc",
    slug: "subagent::truncation-fixture",
    name: "Truncation Fixture",
    kind: AgentComponentKind.Subagent,
    sourceType: SourceType.Repo,
    source: "acme/repo",
    harness: Harness.Claude,
    invocations: 1,
    sessions: 1,
    locPerDollar: 1,
    trend: [1],
    collaborators: ["bob"],
    computeTargetIds: ["target-1"],
    firstSeenAt: "2026-01-01T00:00:00.000Z",
    lastSeenAt: "2026-06-01T00:00:00.000Z",
    properties: { path: "/agents/fixture.md", format: "md" },
    prompt: "Revision 0 body.",
    versions: [revision(0, true), revision(1, false)],
    resolvedState: ComponentResolvedState.Resolved,
    sessionsTab: [],
    sessionsTabTruncated: false,
    branchesTab: [],
    branchesTabTruncated: false,
    provenance: [],
    usageSessions: [],
    locDelta: null,
    successRate: null,
    successDelta: null,
    tokenEfficiencyDelta: null,
    efficiencyTrend: [],
    mergedPrs: null,
    ...overrides,
  };
}

function testDetailSource(
  detail: AgentComponentDetail
): AgentComponentsDataSource {
  return {
    scope: "test-detail-versions-truncated",
    honorsDateWindow: false,
    list: () => Promise.reject(new Error("list unused in these tests")),
    detail: () => Promise.resolve(detail),
  };
}

function renderDetail(detail: AgentComponentDetail) {
  render(
    <AppCoreStoryProviders enabledFlags={[]}>
      <AgentComponentsDataSourceProvider dataSource={testDetailSource(detail)}>
        <AgentDetail backHref="/acme/agents" slug={detail.id} />
      </AgentComponentsDataSourceProvider>
    </AppCoreStoryProviders>
  );
}

describe("AgentDetail Definition panel — ISS-5029 truncation marker", () => {
  it("truncated: says the history is incomplete", async () => {
    renderDetail(makeDetail({ versionsTruncated: true }));

    expect(await screen.findByText(TRUNCATION_CAPTION)).toBeInTheDocument();
  });

  it("truncated + a SINGLE retained revision: the caption stands alone, with no version selector on screen", async () => {
    renderDetail(
      makeDetail({ versions: [revision(0, true)], versionsTruncated: true })
    );

    expect(await screen.findByText(TRUNCATION_CAPTION)).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("NOT truncated: stays silent", async () => {
    renderDetail(makeDetail({ versionsTruncated: false }));

    await screen.findByText("Definition");
    expect(screen.queryByText(TRUNCATION_CAPTION)).not.toBeInTheDocument();
  });

  it("field ABSENT (an older cloud / the desktop local read): stays silent", async () => {
    const detail = makeDetail();
    expect(Object.hasOwn(detail, "versionsTruncated")).toBe(false);

    renderDetail(detail);

    await screen.findByText("Definition");
    expect(screen.queryByText(TRUNCATION_CAPTION)).not.toBeInTheDocument();
  });
});
