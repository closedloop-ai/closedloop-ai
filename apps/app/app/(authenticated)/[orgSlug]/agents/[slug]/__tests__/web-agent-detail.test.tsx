import {
  type AgentComponentDetail,
  AgentComponentKind,
  ComponentResolvedState,
  Harness,
  SourceType,
} from "@repo/api/src/types/agent-component";
import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { createAgentSessionListItemFixture } from "@repo/app/agents/components/sessions/session-list-fixtures";
import { AGENT_DETAIL_FIELD_LABELS } from "@repo/app/agents/components/workspace/agent-detail-details";
import { ApiError } from "@repo/app/shared/api/api-error";
import {
  DetailsTabGroupId,
  detailsTabGroupSelector,
} from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-model";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WebAgentDetail } from "../web-agent-detail";

const AGENT_DETAILS_GROUP = detailsTabGroupSelector(
  DetailsTabGroupId.AgentDetails
);

let detailSearchParams = "";
vi.mock("next/navigation", () => ({
  usePathname: () => "/agents/skill::rtk",
  useParams: () => ({ orgSlug: "org-test" }),
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    back: vi.fn(),
    refresh: vi.fn(),
  }),
  useSearchParams: () => new URLSearchParams(detailSearchParams),
}));

const detail: AgentComponentDetail = {
  id: "uuid-1",
  slug: "skill::rtk-optimizer",
  name: "RTK Optimizer",
  kind: AgentComponentKind.Skill,
  sourceType: SourceType.Repo,
  source: "acme/repo",
  harness: Harness.Claude,
  invocations: 10,
  sessions: 3,
  locPerDollar: 2,
  trend: [1, 2],
  collaborators: [],
  computeTargetIds: ["t1"],
  firstSeenAt: "2026-01-01T00:00:00.000Z",
  lastSeenAt: "2026-06-01T00:00:00.000Z",
  properties: { path: "/skills/rtk.md", format: "md" },
  prompt: "Optimize tokens.",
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
};

let detailResult: {
  data: AgentComponentDetail | undefined;
  isLoading: boolean;
  isError: boolean;
  error?: unknown;
} = { data: detail, isLoading: false, isError: false };

vi.mock("@repo/app/agents/hooks/use-agent-component-detail", () => ({
  useAgentComponentDetail: () => detailResult,
}));

vi.mock("@repo/app/agents/hooks/use-agent-component-token-trend", () => ({
  useAgentComponentTokenTrend: () => ({
    data: { slug: "skill::rtk", models: [], points: [] },
    isLoading: false,
    isError: false,
  }),
}));

const RE_TOKEN_TREND = /^token trend$/i;
const RE_NOT_FOUND = /component not found/i;
const RE_BACK_TO_AGENTS = /back to agents/i;

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <AppCoreStoryProviders
      apiRoutes={[
        {
          method: "GET",
          path: "/agent-sessions",
          respond: () => ({
            componentScope: detail.slug,
            items: detail.sessionsTab,
            total: detail.sessions,
            viewerScope: AgentSessionViewerScope.Organization,
          }),
        },
        {
          method: "GET",
          path: "/agent-sessions/usage",
          respond: () => ({
            componentScope: detail.slug,
            totalSessions: detail.sessions,
          }),
        },
        { method: "GET", path: "/artifacts/favorites", respond: () => [] },
      ]}
    >
      {children}
    </AppCoreStoryProviders>
  );
}

beforeEach(() => {
  detailSearchParams = "";
  vi.clearAllMocks();
  detailResult = { data: detail, isLoading: false, isError: false };
});

describe("WebAgentDetail", () => {
  it("renders a not-found state with an org-scoped 'Back to Agents' link on a 404", async () => {
    detailResult = {
      data: undefined,
      isLoading: false,
      isError: true,
      error: new ApiError("Not Found", 404),
    };

    render(
      <Wrapper>
        <WebAgentDetail orgSlug="org-test" slug="missing" />
      </Wrapper>
    );

    expect(await screen.findByText(RE_NOT_FOUND)).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: RE_BACK_TO_AGENTS })
    ).toHaveAttribute("href", "/org-test/agents");
  });

  it("renders the shared Details sections on the Details tab", async () => {
    detailSearchParams = "tab=details";
    render(
      <Wrapper>
        <WebAgentDetail orgSlug="org-test" slug="skill::rtk" />
      </Wrapper>
    );
    await screen.findByRole("heading", { level: 2, name: RE_TOKEN_TREND });
    const group = document.querySelector(AGENT_DETAILS_GROUP);
    expect(group).not.toBeNull();
    expect(
      within(group as HTMLElement).getByText(AGENT_DETAIL_FIELD_LABELS.type)
    ).toBeInTheDocument();
  });

  it("preserves the web-only 'Token trend' analytics section", async () => {
    detailSearchParams = "tab=details";

    render(
      <Wrapper>
        <WebAgentDetail orgSlug="org-test" slug="skill::rtk" />
      </Wrapper>
    );

    expect(
      await screen.findByRole("heading", { level: 2, name: RE_TOKEN_TREND })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { level: 3, name: RE_TOKEN_TREND })
    ).toBeNull();
  });

  it("renders the Sessions-tab name as a link to the org-scoped session route", async () => {
    detail.sessionsTab = [
      createAgentSessionListItemFixture({
        id: "session-42",
        name: "linked-session",
      }),
    ];

    render(
      <Wrapper>
        <WebAgentDetail orgSlug="org-test" slug="skill::rtk" />
      </Wrapper>
    );

    const link = await screen.findByRole("link", { name: "linked-session" });
    expect(link).toHaveAttribute("href", "/org-test/sessions/session-42");

    detail.sessionsTab = [];
  });

  it("states the true session total through the web wrapper mount (ISS-5464)", async () => {
    detail.sessions = 1218;
    detail.sessionsTab = [
      createAgentSessionListItemFixture({
        id: "session-1",
        name: "bounded-session",
      }),
    ];
    detail.sessionsTabTruncated = true;

    render(
      <Wrapper>
        <WebAgentDetail orgSlug="org-test" slug="skill::rtk" />
      </Wrapper>
    );

    expect(
      await screen.findByText("Showing 1-1 of 1,218 sessions")
    ).toBeInTheDocument();

    detail.sessions = 3;
    detail.sessionsTab = [];
    detail.sessionsTabTruncated = false;
  });
});
