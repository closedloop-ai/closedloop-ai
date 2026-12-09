import { NORMALIZER_CONTRACT_VERSION } from "@repo/api/src/definition-fingerprint";
import {
  type AgentComponentDetail,
  AgentComponentKind,
  ComponentResolvedState,
  Harness,
  SourceType,
} from "@repo/api/src/types/agent-component";
import {
  COMPONENT_RESOLUTION_LABELS,
  ComponentResolutionDisplayState,
} from "@repo/api/src/types/component-resolution";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import type { AgentComponentsDataSource } from "../../../data-source/agent-components-data-source";
import { AgentComponentsDataSourceProvider } from "../../../data-source/provider";
import { AgentDetail } from "../agent-detail";

const RESOLVED =
  COMPONENT_RESOLUTION_LABELS[ComponentResolutionDisplayState.Resolved];
const UNRESOLVED =
  COMPONENT_RESOLUTION_LABELS[ComponentResolutionDisplayState.Unresolved];
const UNAVAILABLE =
  COMPONENT_RESOLUTION_LABELS[ComponentResolutionDisplayState.Unavailable];
const CONTRACT_MISMATCH =
  COMPONENT_RESOLUTION_LABELS[ComponentResolutionDisplayState.ContractMismatch];
const STALE =
  COMPONENT_RESOLUTION_LABELS[ComponentResolutionDisplayState.StaleDefinition];

function makeDetail(
  overrides: Partial<AgentComponentDetail> = {}
): AgentComponentDetail {
  return {
    id: "uuid-detail-res",
    slug: "subagent::resolution-fixture",
    name: "Resolution Fixture",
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
    prompt: "Fixture prompt.",
    versions: [],
    resolvedState: ComponentResolvedState.Unresolved,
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
    scope: "test-detail-resolution",
    honorsDateWindow: false,
    list: () => Promise.reject(new Error("list unused in resolution tests")),
    detail: () => Promise.resolve(detail),
  };
}

function Wrapper({
  children,
  dataSource,
}: {
  children: ReactNode;
  dataSource: AgentComponentsDataSource;
}) {
  return (
    <AppCoreStoryProviders>
      <AgentComponentsDataSourceProvider dataSource={dataSource}>
        {children}
      </AgentComponentsDataSourceProvider>
    </AppCoreStoryProviders>
  );
}

function renderDetail(detail: AgentComponentDetail) {
  render(
    <Wrapper dataSource={testDetailSource(detail)}>
      <AgentDetail backHref="/acme/agents" slug={detail.id} />
    </Wrapper>
  );
}

function currentRevision(normalizerContractVersion: number) {
  return {
    hash: "aaaaaaa0000",
    definitionHash: "def-hash-current",
    normalizerContractVersion,
    source: "",
    format: "md",
    createdAt: "2026-06-01T00:00:00.000Z",
    isCurrent: true,
    content: "Fixture prompt.",
  };
}

describe("AgentDetail — resolution badge derives from the real production wiring", () => {
  it("renders 'Resolved' when data.resolvedState is resolved (current contract)", async () => {
    renderDetail(
      makeDetail({
        resolvedState: ComponentResolvedState.Resolved,
        versions: [currentRevision(NORMALIZER_CONTRACT_VERSION)],
      })
    );
    expect(await screen.findByText(RESOLVED.label)).toBeInTheDocument();
  });

  it("renders 'Unresolved' for a legacy / name-only row", async () => {
    renderDetail(
      makeDetail({ resolvedState: ComponentResolvedState.Unresolved })
    );
    expect(await screen.findByText(UNRESOLVED.label)).toBeInTheDocument();
  });

  it("renders 'Unavailable' (never a lying 'Resolved') for a missing definition", async () => {
    renderDetail(makeDetail({ resolvedState: ComponentResolvedState.Missing }));
    expect(await screen.findByText(UNAVAILABLE.label)).toBeInTheDocument();
    expect(screen.queryByText(RESOLVED.label)).not.toBeInTheDocument();
  });

  it("renders 'Unavailable' for an inaccessible (permission-denied) definition", async () => {
    renderDetail(
      makeDetail({ resolvedState: ComponentResolvedState.Inaccessible })
    );
    expect(await screen.findByText(UNAVAILABLE.label)).toBeInTheDocument();
  });

  it("renders 'Contract mismatch' via the real wiring when the CURRENT revision's normalizer contract is unknown", async () => {
    renderDetail(
      makeDetail({
        resolvedState: ComponentResolvedState.Resolved,
        versions: [currentRevision(NORMALIZER_CONTRACT_VERSION + 1)],
      })
    );
    expect(
      await screen.findByText(CONTRACT_MISMATCH.label)
    ).toBeInTheDocument();
    expect(screen.queryByText(RESOLVED.label)).not.toBeInTheDocument();
    expect(screen.queryByText(STALE.label)).not.toBeInTheDocument();
  });

  it("stays 'Resolved' (older-client compat) when the current revision carries no normalizer contract", async () => {
    renderDetail(
      makeDetail({
        resolvedState: ComponentResolvedState.Resolved,
        versions: [
          {
            hash: "aaaaaaa0000",
            source: "",
            format: "md",
            createdAt: "2026-06-01T00:00:00.000Z",
            isCurrent: true,
            content: "Fixture prompt.",
          },
        ],
      })
    );
    expect(await screen.findByText(RESOLVED.label)).toBeInTheDocument();
    expect(screen.queryByText(CONTRACT_MISMATCH.label)).not.toBeInTheDocument();
  });
});
