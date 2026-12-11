import {
  type AgentComponentDetail,
  AgentComponentKind,
  ComponentResolvedState,
  Harness,
  SourceType,
} from "@repo/api/src/types/agent-component";
import { EMPTY_COHORT_DELIVERY_METRICS } from "@repo/api/src/types/analytics";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import type { AgentComponentsDataSource } from "../../../data-source/agent-components-data-source";
import { AgentComponentsDataSourceProvider } from "../../../data-source/provider";
import { AgentDetail } from "../agent-detail";

const DIGEST =
  "c22ccd465ae7be300736a0ed014fbbc9a9721872ab6cf5cab5c1e5f72d5e26dd";
const HASH_SLUG = `subagent::${DIGEST}`;

type DetailBranchRow = AgentComponentDetail["branchesTab"][number];

const unmeasuredBranch = {
  prState: null,
  additions: null,
  deletions: null,
  filesChanged: null,
  estimatedCostUsd: null,
} as DetailBranchRow;

function honestyFixture(): AgentComponentDetail {
  return {
    ...EMPTY_COHORT_DELIVERY_METRICS,
    id: "uuid-detail-1",
    slug: HASH_SLUG,
    name: "My Orchestrator Agent",
    kind: AgentComponentKind.Subagent,
    sourceType: SourceType.Repo,
    source: "acme/repo",
    harness: Harness.Claude,
    invocations: 42,
    sessions: 7247,
    locPerDollar: 9.03,
    trend: [],
    collaborators: [],
    computeTargetIds: [],
    firstSeenAt: "2026-01-01T00:00:00.000Z",
    lastSeenAt: "2026-06-01T00:00:00.000Z",
    properties: { format: "md", path: "" },
    prompt: "Coordinate work efficiently.",
    versions: [],
    resolvedState: ComponentResolvedState.Unresolved,
    sessionsTab: [],
    sessionsTabTruncated: false,
    branchesTab: [unmeasuredBranch, unmeasuredBranch],
    branchesTabTruncated: false,
    provenance: [],
    usageSessions: [],
    mergedPrs: 996,
    mergedPrsTruncated: true,
  };
}

function detailSource(detail: AgentComponentDetail): AgentComponentsDataSource {
  return {
    scope: "test-honesty-wiring",
    honorsDateWindow: false,
    list: () => Promise.reject(new Error("list unused in detail tests")),
    detail: () => Promise.resolve(detail),
  };
}

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <AppCoreStoryProviders>
      <AgentComponentsDataSourceProvider
        dataSource={detailSource(honestyFixture())}
      >
        {children}
      </AgentComponentsDataSourceProvider>
    </AppCoreStoryProviders>
  );
}

const renderDetail = () =>
  render(
    <Wrapper>
      <AgentDetail backHref="/agents" slug={HASH_SLUG} />
    </Wrapper>
  );

const RE_LINES_SHIPPED = /lines shipped/i;
const RE_TOTAL_COST = /total cost/i;
const RE_MERGED_PRS = /merged prs/i;

describe("AgentDetail honesty wiring", () => {
  it("drops the two cards nothing measured (ISS-5519)", async () => {
    renderDetail();
    await screen.findByText(RE_MERGED_PRS);

    expect(screen.queryByText(RE_LINES_SHIPPED)).toBeNull();
    expect(screen.queryByText(RE_TOTAL_COST)).toBeNull();
  });

  it("keeps the LOC/$ the server did compute (ISS-5519)", async () => {
    renderDetail();

    expect(await screen.findByText("9.03")).toBeInTheDocument();
  });

  it("never publishes the content-hash digest under the title (ISS-5518)", async () => {
    renderDetail();
    await screen.findByText(RE_MERGED_PRS);

    expect(screen.queryByText(DIGEST)).toBeNull();
  });

  it("discloses the capped Merged PRs population (ISS-5521)", async () => {
    renderDetail();

    expect(await screen.findByText("996+")).toBeInTheDocument();
  });
});
