import {
  type AgentComponentDetail,
  AgentComponentKind,
  ComponentResolvedState,
  Harness,
  SourceType,
} from "@repo/api/src/types/agent-component";
import type { TokenTrendResponse } from "@repo/api/src/types/agent-component-analytics";
import { TOKEN_TREND_WINDOW_DISCLOSURE_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WebAgentDetail } from "../web-agent-detail";

const mockUseOrganization = vi.fn(() => ({
  membership: { role: "org:member" },
}));
vi.mock("@repo/auth/client", () => ({
  useOrganization: () => mockUseOrganization(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/agents/skill::rtk-optimizer",
  useParams: () => ({ orgSlug: "org-test" }),
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    back: vi.fn(),
    refresh: vi.fn(),
  }),
  useSearchParams: () => new URLSearchParams("tab=details"),
}));

const SLUG = "skill::rtk-optimizer";

const detail: AgentComponentDetail = {
  id: "uuid-1",
  slug: SLUG,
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

vi.mock("@repo/app/agents/hooks/use-agent-component-detail", () => ({
  useAgentComponentDetail: () => ({
    data: detail,
    isLoading: false,
    isError: false,
  }),
}));

const RE_WINDOW = /last 90 days/i;
const RE_TRUNCATED = /most recent sessions only/i;
const RE_TOKEN_TREND_PATH = /\/token-trend$/;

function tokenTrendBody(
  overrides: Partial<TokenTrendResponse> = {}
): TokenTrendResponse {
  return {
    slug: SLUG,
    models: ["claude-opus-4-5"],
    points: [
      {
        sessionId: "s1",
        sessionStartedAt: "2026-08-01T10:00:00.000Z",
        model: "claude-opus-4-5",
        inputTokens: 100,
        outputTokens: 50,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        estimatedCostUsd: 0.1,
        runtimeMs: 1000,
        componentInvocations: 1,
        componentErrorCount: 0,
      },
    ],
    appliedWindow: {
      since: "2026-06-08T12:00:00.000Z",
      until: "2026-09-06T12:00:00.000Z",
    },
    truncated: true,
    ...overrides,
  };
}

const requestedPaths: string[] = [];

function tokenTrendRoute(body: TokenTrendResponse): FixtureRoute {
  return {
    method: "GET",
    path: "/agent-components/*",
    respond: ({ pathname }) => {
      requestedPaths.push(pathname);
      return body;
    },
  };
}

function renderRoute(body: TokenTrendResponse, flagOn: boolean) {
  return render(
    <AppCoreStoryProviders
      apiRoutes={[tokenTrendRoute(body)]}
      enabledFlags={
        flagOn ? [TOKEN_TREND_WINDOW_DISCLOSURE_FEATURE_FLAG_KEY] : []
      }
    >
      <WebAgentDetail orgSlug="org-test" slug={SLUG} />
    </AppCoreStoryProviders>
  );
}

describe("ISS-9622: token-trend window disclosure across the app boundary", () => {
  beforeEach(() => {
    requestedPaths.length = 0;
  });

  it("renders the window and truncation the HTTP response actually carried", async () => {
    renderRoute(tokenTrendBody(), true);

    expect(await screen.findByText(RE_WINDOW)).toBeInTheDocument();
    expect(screen.getByText(RE_TRUNCATED)).toBeInTheDocument();
    expect(requestedPaths.some((p) => RE_TOKEN_TREND_PATH.test(p))).toBe(true);
  });

  it("states the window without claiming truncation when the response dropped nothing", async () => {
    renderRoute(tokenTrendBody({ truncated: undefined }), true);

    expect(await screen.findByText(RE_WINDOW)).toBeInTheDocument();
    expect(screen.queryByText(RE_TRUNCATED)).not.toBeInTheDocument();
  });

  it("stays silent while the gate is closed even though the response disclosed both", async () => {
    renderRoute(tokenTrendBody(), false);

    await vi.waitFor(() =>
      expect(requestedPaths.some((p) => RE_TOKEN_TREND_PATH.test(p))).toBe(true)
    );
    expect(screen.queryByText(RE_WINDOW)).not.toBeInTheDocument();
    expect(screen.queryByText(RE_TRUNCATED)).not.toBeInTheDocument();
  });
});
