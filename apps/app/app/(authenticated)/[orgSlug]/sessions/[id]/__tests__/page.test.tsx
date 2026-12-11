import { AgentComponentInvocationAnchorKind } from "@repo/api/src/types/agent-component-invocation";
import {
  OnboardingAnalyticsEvent,
  OnboardingAnalyticsPageName,
  OnboardingAnalyticsProperty,
} from "@repo/api/src/types/onboarding-analytics";
import {
  Surface,
  type SurfaceAnalyticsCapture,
} from "@repo/api/src/types/surface-analytics";
import { createAgentSessionDetailFixture } from "@repo/app/agents/components/detail/agent-session-detail-fixtures";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import { SurfaceAnalyticsProvider } from "@repo/app/shared/observability/surface-analytics-context";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SessionDetailPage from "../page";

const {
  featureFlagEnabledMock,
  headerMock,
  routeParamsMock,
  searchParamsMock,
  sharedShellViewMock,
  shellTab,
  useAgentSessionDetailMock,
} = vi.hoisted(() => ({
  shellTab: { value: "sessions" },
  featureFlagEnabledMock: vi.fn(),
  headerMock: vi.fn(),
  routeParamsMock: vi.fn(),
  searchParamsMock: vi.fn(),
  sharedShellViewMock: vi.fn(),
  useAgentSessionDetailMock: vi.fn(),
}));

vi.mock("@repo/app/agents/components/detail/agent-session-shell-view", () => ({
  AgentSessionShellView: sharedShellViewMock,
}));

vi.mock("@repo/app/agents/hooks/use-agent-sessions", () => ({
  useAgentSessionDetail: useAgentSessionDetailMock,
}));

vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabled: (flag: string) => featureFlagEnabledMock(flag),
  useFeatureFlagEnabledOptional: (flag: string) => featureFlagEnabledMock(flag),
}));

vi.mock("@repo/navigation/use-route-params", () => ({
  useRouteParams: routeParamsMock,
}));

vi.mock("@repo/navigation/use-search-params-value", () => ({
  useSearchParamsValue: searchParamsMock,
}));

vi.mock("@/app/(authenticated)/components/header", () => ({
  Header: headerMock,
}));

vi.mock("@/hooks/use-org-slug", () => ({
  useOrgSlug: () => "acme",
}));

vi.mock(
  "@repo/app/shared/components/artifact-detail-shell/use-artifact-detail-tab-route",
  () => ({
    useArtifactDetailTabRoute: () => ({ activeTab: shellTab.value }),
  })
);

describe("org session detail wrapper", () => {
  beforeEach(() => {
    featureFlagEnabledMock.mockReset();
    featureFlagEnabledMock.mockReturnValue(false);
    headerMock.mockReset();
    routeParamsMock.mockReset();
    searchParamsMock.mockReset();
    sharedShellViewMock.mockReset();
    sharedShellViewMock.mockReset();
    useAgentSessionDetailMock.mockReset();
    globalThis.localStorage.clear();
    shellTab.value = ArtifactDetailTab.Sessions;
    routeParamsMock.mockReturnValue({ id: "session-detail-1" });
    searchParamsMock.mockReturnValue(new URLSearchParams());
    useAgentSessionDetailMock.mockReturnValue({
      data: createAgentSessionDetailFixture(),
      isFetching: false,
      isLoading: false,
      refetch: vi.fn(),
    });
    headerMock.mockReturnValue(<div data-testid="header" />);
    sharedShellViewMock.mockReturnValue(<div data-testid="shared-shell" />);
  });

  it("mounts the shared shell with the existing session inputs", () => {
    render(<SessionDetailPage />);
    expect(screen.getByTestId("shared-shell")).toBeDefined();
    expect(sharedShellViewMock).toHaveBeenCalledWith(
      expect.objectContaining({
        session: useAgentSessionDetailMock.mock.results[0]?.value.data,
        backHref: "/acme/sessions",
        buildTranscriptFileHref: expect.any(Function),
        buildArtifactHref: expect.any(Function),
        getBranchHref: expect.any(Function),
      }),
      undefined
    );
    expect(useAgentSessionDetailMock).toHaveBeenCalledTimes(1);
  });

  it("emits the aha page_viewed only when the detail read succeeds", () => {
    const capture = vi.fn<SurfaceAnalyticsCapture>();
    const pageViewedCalls = () =>
      capture.mock.calls.filter(
        ([event]) => event === OnboardingAnalyticsEvent.PageViewed
      );

    useAgentSessionDetailMock.mockReturnValue({
      data: undefined,
      isFetching: false,
      isLoading: false,
      isSuccess: false,
      refetch: vi.fn(),
    });
    const failed = render(
      <SurfaceAnalyticsProvider capture={capture} surface={Surface.Web}>
        <SessionDetailPage />
      </SurfaceAnalyticsProvider>
    );
    expect(pageViewedCalls()).toHaveLength(0);
    failed.unmount();

    useAgentSessionDetailMock.mockReturnValue({
      data: createAgentSessionDetailFixture(),
      isFetching: false,
      isLoading: false,
      isSuccess: true,
      refetch: vi.fn(),
    });
    render(
      <SurfaceAnalyticsProvider capture={capture} surface={Surface.Web}>
        <SessionDetailPage />
      </SurfaceAnalyticsProvider>
    );
    expect(pageViewedCalls()).toHaveLength(1);
    expect(pageViewedCalls()[0]?.[1]).toMatchObject({
      [OnboardingAnalyticsProperty.PageName]:
        OnboardingAnalyticsPageName.SessionDetail,
    });
  });

  it("threads an addressed comment from the URL", () => {
    searchParamsMock.mockReturnValue(
      new URLSearchParams({ comment: "comment-7" })
    );

    render(<SessionDetailPage />);

    expect(sharedShellViewMock).toHaveBeenCalledWith(
      expect.objectContaining({ selectedThreadId: "comment-7" }),
      undefined
    );
  });

  it.each([
    [ArtifactDetailTab.Sessions, true],
    [ArtifactDetailTab.Details, false],
  ])(
    "shows the pane's own header button on the %s tab: %s (ISS-12300 D3)",
    (tab, shown) => {
      shellTab.value = tab;
      headerMock.mockImplementation(({ children }) => <div>{children}</div>);
      render(<SessionDetailPage />);

      expect(
        screen.queryAllByRole("button", { name: HIDE_COMMENTS })
      ).toHaveLength(shown ? 1 : 0);
    }
  );

  it("addresses no comment when the URL names none", () => {
    render(<SessionDetailPage />);

    expect(sharedShellViewMock).toHaveBeenCalledWith(
      expect.objectContaining({ selectedThreadId: null }),
      undefined
    );
  });

  it("threads a validated invocation anchor from the URL", () => {
    searchParamsMock.mockReturnValue(
      new URLSearchParams({
        file: "subagent:agent-1",
        invocationAnchor: JSON.stringify({
          kind: AgentComponentInvocationAnchorKind.UserTurn,
          userTurnId: "turn-1",
        }),
      })
    );

    render(<SessionDetailPage />);

    expect(sharedShellViewMock).toHaveBeenCalledWith(
      expect.objectContaining({
        transcriptFileKey: "subagent:agent-1",
        invocationAnchor: {
          kind: AgentComponentInvocationAnchorKind.UserTurn,
          userTurnId: "turn-1",
        },
      }),
      undefined
    );
  });

  it("keeps org chrome, route id, and body prop ownership without a flag gate (FEA-4155)", () => {
    render(<SessionDetailPage />);

    expect(
      screen.getByTestId("shared-shell").closest("[data-feature-flag]")
    ).toBeNull();
    expect(useAgentSessionDetailMock).toHaveBeenCalledWith("session-detail-1");
    expect(headerMock).toHaveBeenCalledWith(
      {
        breadcrumbs: [
          { label: "Sessions", href: "/acme/sessions" },
          { label: "Desktop implementation session" },
        ],
        children: expect.anything(),
        suppressPageHeading: true,
      },
      undefined
    );
    expect(sharedShellViewMock).toHaveBeenCalledWith(
      expect.not.objectContaining({ breadcrumbsHref: expect.anything() }),
      undefined
    );
    expect(sharedShellViewMock).toHaveBeenCalledWith(
      expect.objectContaining({
        backHref: "/acme/sessions",
        isLoading: false,
      }),
      undefined
    );
  });

  it("coerces absent route ids to the disabled hook id", () => {
    routeParamsMock.mockReturnValue({ id: ["bad"] });

    render(<SessionDetailPage />);

    expect(useAgentSessionDetailMock).toHaveBeenCalledWith("");
  });

  it("tags the session's Branch cross-link href with ?from=session", () => {
    render(<SessionDetailPage />);

    const props = sharedShellViewMock.mock.calls.at(-1)?.[0] as {
      getBranchHref?: (branchArtifactId: string) => string;
    };
    expect(props?.getBranchHref?.("branch-xyz")).toBe(
      "/acme/branches/branch-xyz?from=session"
    );
  });
});

const HIDE_COMMENTS = "Hide comments rail";
