import {
  OnboardingAnalyticsEvent,
  OnboardingAnalyticsPageName,
  OnboardingAnalyticsProperty,
  SessionVolumeBucket,
} from "@repo/api/src/types/onboarding-analytics";
import {
  Surface,
  type SurfaceAnalyticsCapture,
} from "@repo/api/src/types/surface-analytics";
import { DashboardContentState } from "@repo/app/insights/components/overview/dashboard-content-state";
import {
  DASHBOARD_PAGE_DESCRIPTION,
  DASHBOARD_PAGE_TITLE,
} from "@repo/app/insights/lib/dashboard-header-copy";
import { DESKTOP_DOWNLOAD_DESCRIPTION } from "@repo/app/onboarding/lib/desktop-download-copy";
import { SurfaceAnalyticsProvider } from "@repo/app/shared/observability/surface-analytics-context";
import { expectCriticalAxeClean } from "@repo/app/test/a11y/axe";
import {
  A11yTheme,
  expectElementContrast,
  themeBackground,
} from "@repo/app/test/a11y/contrast";
import { A11yThemeRoot } from "@repo/app/test/a11y/react";
import { render, screen, waitFor } from "@testing-library/react";
import { type ReactNode, useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import DashboardPage from "../page";

vi.mock("@repo/app/insights/components/insights-data-source-provider", () => ({
  WebInsightsDataSourceProvider: ({
    children,
    teamScopes,
  }: {
    children: ReactNode;
    teamScopes?: boolean;
  }) => (
    <div
      data-team-scopes={String(teamScopes)}
      data-testid="web-insights-provider"
    >
      {children}
    </div>
  ),
}));

vi.mock(
  "@repo/app/insights/components/overview/insights-overview-dashboard",
  () => ({
    InsightsOverviewDashboard: ({
      emptyStateAction,
      emptyStateDescription,
      getSessionHref,
      onContentStateChange,
      onSessionVolumeReport,
    }: {
      emptyStateAction?: ReactNode;
      emptyStateDescription?: string;
      getSessionHref: (session: { id: string }) => string;
      onContentStateChange?: (state: DashboardContentState) => void;
      onSessionVolumeReport?: (report: unknown) => void;
    }) => {
      useEffect(() => {
        onContentStateChange?.(
          dashboardContentStateForRoute.value ?? DashboardContentState.Ready
        );
        onSessionVolumeReport?.(sessionVolumeReportForRoute.value);
      }, [onContentStateChange, onSessionVolumeReport]);
      return (
        <section aria-label="Insights overview">
          <h2>Recent Sessions</h2>
          <a href={getSessionHref({ id: "session-1" })}>Session one</a>
          {emptyStateDescription ? <p>{emptyStateDescription}</p> : null}
          {emptyStateAction}
        </section>
      );
    },
  })
);

vi.mock("@/app/(authenticated)/components/header", () => ({
  Header: ({ breadcrumbs }: { breadcrumbs: { label: string }[] }) => (
    <header>
      {breadcrumbs.map((breadcrumb) => breadcrumb.label).join(" / ")}
    </header>
  ),
}));

vi.mock("@/hooks/use-org-slug", () => ({
  useOrgSlug: () => "acme",
}));

const {
  currentUserState,
  dashboardContentStateForRoute,
  deferTour,
  finishTour,
  guidedTour,
  readTourRun,
  renderDashboardTourHost,
  sessionVolumeReportForRoute,
  setViewContextProperty,
} = vi.hoisted(() => ({
  currentUserState: {
    value: {
      data: { id: "user-1" } as { id: string } | undefined,
      isError: false,
      isSuccess: true,
    },
  },
  dashboardContentStateForRoute: {
    value: null as DashboardContentState | null,
  },
  deferTour: vi.fn(),
  finishTour: vi.fn(),
  guidedTour: { tourRequested: true },
  readTourRun: vi.fn(),
  renderDashboardTourHost: vi.fn(),
  sessionVolumeReportForRoute: {
    value: {
      orgSessionCount: null,
      userSessionCounts: null,
    } as {
      orgSessionCount: number | null;
      userSessionCounts: readonly { count: number; userId: string }[] | null;
    },
  },
  setViewContextProperty: vi.fn(),
}));

vi.mock("@repo/app/users/hooks/use-users", () => ({
  useCurrentUser: () => currentUserState.value,
}));

vi.mock("../dashboard-tour-host", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../dashboard-tour-host")>();
  return {
    ...actual,
    useDashboardTourRun: (
      args: Parameters<typeof actual.useDashboardTourRun>[0]
    ) => {
      const run = actual.useDashboardTourRun(args);
      readTourRun(args, run);
      return run;
    },
    DashboardTourHost: (
      props: Parameters<typeof actual.DashboardTourHost>[0]
    ) => {
      renderDashboardTourHost(props);
      return <actual.DashboardTourHost {...props} />;
    },
  };
});

vi.mock("@repo/app/onboarding/hooks/use-guided-dashboard-tour", () => ({
  useGuidedDashboardTour: () => ({
    deferTour,
    finishTour,
    tourRequested: guidedTour.tourRequested,
  }),
}));

vi.mock("@datadog/browser-rum", () => ({
  datadogRum: { setViewContextProperty },
}));

describe("DashboardPage RUM range attribute (ISS-7250)", () => {
  afterEach(() => {
    setViewContextProperty.mockReset();
    localStorage.clear();
  });

  it("tags the view with the persisted 90-day selection", () => {
    localStorage.setItem("shared:date-range:web", JSON.stringify("90d"));

    render(<DashboardPage />);

    expect(setViewContextProperty.mock.calls).toEqual([["range_days", "90"]]);
  });

  it("tags the view with the 7-day default when nothing is persisted", () => {
    render(<DashboardPage />);

    expect(setViewContextProperty.mock.calls).toEqual([["range_days", "7"]]);
  });
});

describe("DashboardPage tour mount (ISS-8351)", () => {
  afterEach(() => {
    readTourRun.mockReset();
    renderDashboardTourHost.mockReset();
  });

  it("mounts the tour host with what the guided-onboarding client read", () => {
    readTourRun.mockClear();
    renderDashboardTourHost.mockClear();

    render(<DashboardPage />);

    expect(readTourRun.mock.calls[0]?.[0]).toMatchObject({
      onDeferTour: deferTour,
      onFinishTour: finishTour,
      tourRequested: true,
    });
    expect(renderDashboardTourHost.mock.calls[0]?.[0]).toEqual({
      run: readTourRun.mock.calls[0]?.[1],
    });
  });

  it("relays the dashboard's own report of what it is rendering", () => {
    readTourRun.mockClear();

    render(<DashboardPage />);

    const states = readTourRun.mock.calls.map(
      (call) =>
        (call[0] as { dashboardContentState: string }).dashboardContentState
    );
    expect(states[0]).toBe(DashboardContentState.Loading);
    expect(states.at(-1)).toBe(DashboardContentState.Ready);
  });
});

describe("DashboardPage Tour control (ISS-10929)", () => {
  it("renders no Tour control", () => {
    render(<DashboardPage />);

    const heading = screen.getByRole("heading", {
      level: 1,
      name: DASHBOARD_PAGE_TITLE,
    });
    const titleBlock = heading.parentElement;
    expect(titleBlock).not.toBeNull();
    expect(titleBlock).toHaveTextContent(DASHBOARD_PAGE_DESCRIPTION);
    expect(
      titleBlock?.querySelectorAll("button, a[href], [role='button']")
    ).toHaveLength(0);
    expect(screen.queryByRole("button", { name: TOUR_BUTTON_NAME })).toBeNull();
  });
});

describe("DashboardPage a11y", () => {
  it("renders the dashboard shell directly with no feature-flag gate (FEA-4155)", () => {
    render(<DashboardPage />);

    const sessionLink = screen.getByRole("link", { name: "Session one" });

    expect(screen.getByTestId("web-insights-provider")).toBeInTheDocument();
    expect(sessionLink).toHaveAttribute("href", "/acme/sessions/session-1");
    expect(
      screen.getByRole("heading", { level: 1, name: DASHBOARD_PAGE_TITLE })
    ).toBeInTheDocument();
    expect(screen.getByText(DASHBOARD_PAGE_DESCRIPTION)).toBeInTheDocument();
    expect(sessionLink.closest("[data-feature-flag]")).toBeNull();
  });

  it("does not ask the provider for team scopes it cannot render", () => {
    render(<DashboardPage />);

    expect(screen.getByTestId("web-insights-provider")).toHaveAttribute(
      "data-team-scopes",
      "undefined"
    );
  });

  it.each([A11yTheme.Light, A11yTheme.Dark])(
    "keeps the dashboard route critical a11y and contrast clean in %s theme",
    async (theme) => {
      const { container } = render(
        <A11yThemeRoot theme={theme}>
          <DashboardPage />
        </A11yThemeRoot>
      );

      await expectCriticalAxeClean(container);
      expectElementContrast(screen.getByText("Recent Sessions"), {
        background: themeBackground(theme),
        label: `dashboard route ${theme}`,
      });
    }
  );

  it.each([A11yTheme.Light, A11yTheme.Dark])(
    "keeps the installer-gap empty state critical a11y clean in %s theme",
    async (theme) => {
      const priorPlatform = Object.getOwnPropertyDescriptor(
        navigator,
        "platform"
      );
      Object.defineProperty(navigator, "platform", {
        configurable: true,
        value: "Win32",
      });
      dashboardContentStateForRoute.value = DashboardContentState.Empty;
      try {
        const { container } = render(
          <A11yThemeRoot theme={theme}>
            <DashboardPage />
          </A11yThemeRoot>
        );

        expect(
          await screen.findByText("Not available for Windows yet")
        ).toBeDefined();
        await expectCriticalAxeClean(container);
      } finally {
        if (priorPlatform) {
          Object.defineProperty(navigator, "platform", priorPlatform);
        } else {
          Reflect.deleteProperty(navigator as unknown as object, "platform");
        }
        dashboardContentStateForRoute.value = null;
      }
    }
  );
});

describe("DashboardPage page_viewed volume buckets (PRD-736 ISS-10501)", () => {
  const capture = vi.fn<SurfaceAnalyticsCapture>();

  function renderWithAnalytics() {
    return render(
      <SurfaceAnalyticsProvider capture={capture} surface={Surface.Web}>
        <DashboardPage />
      </SurfaceAnalyticsProvider>
    );
  }

  function pageViewedCalls() {
    return capture.mock.calls.filter(
      ([event]) => event === OnboardingAnalyticsEvent.PageViewed
    );
  }

  afterEach(() => {
    capture.mockClear();
    currentUserState.value = {
      data: { id: "user-1" },
      isError: false,
      isSuccess: true,
    };
    sessionVolumeReportForRoute.value = {
      orgSessionCount: null,
      userSessionCounts: null,
    };
  });

  it("emits one page_viewed carrying the settled org and own volume buckets", async () => {
    sessionVolumeReportForRoute.value = {
      orgSessionCount: 42,
      userSessionCounts: [{ count: 5, userId: "user-1" }],
    };

    renderWithAnalytics();

    await waitFor(() => {
      expect(pageViewedCalls()).toHaveLength(1);
    });
    expect(pageViewedCalls()[0]?.[1]).toMatchObject({
      [OnboardingAnalyticsProperty.PageName]:
        OnboardingAnalyticsPageName.Dashboard,
      [OnboardingAnalyticsProperty.OrgAnalyzedSessionsVolume]:
        SessionVolumeBucket.TenToNinetyNine,
      [OnboardingAnalyticsProperty.OwnAnalyzedSessionsVolume]:
        SessionVolumeBucket.OneToNine,
    });
  });

  it("holds the emit while the viewer identity is unsettled, then omits absent buckets", async () => {
    currentUserState.value = {
      data: undefined,
      isError: false,
      isSuccess: false,
    };
    const view = renderWithAnalytics();
    expect(pageViewedCalls()).toHaveLength(0);
    view.unmount();

    currentUserState.value = {
      data: undefined,
      isError: true,
      isSuccess: false,
    };
    renderWithAnalytics();
    await waitFor(() => {
      expect(pageViewedCalls()).toHaveLength(1);
    });
    const properties = pageViewedCalls()[0]?.[1];
    expect(properties).toMatchObject({
      [OnboardingAnalyticsProperty.PageName]:
        OnboardingAnalyticsPageName.Dashboard,
    });
    expect(properties).not.toHaveProperty(
      OnboardingAnalyticsProperty.OrgAnalyzedSessionsVolume
    );
    expect(properties).not.toHaveProperty(
      OnboardingAnalyticsProperty.OwnAnalyzedSessionsVolume
    );
  });
});

const TOUR_BUTTON_NAME = /tour/i;

describe("DashboardPage desktop-download empty state (ISS-11261)", () => {
  const RELEASE_PAGE_NAME = "Download desktop app";
  const MAC_INSTALL_NAME = "Download Mac Desktop App";
  const WINDOWS_GAP_HEADLINE = "Not available for Windows yet";

  let platformDescriptor: PropertyDescriptor | undefined;

  function stubPlatform(platform: string) {
    platformDescriptor = Object.getOwnPropertyDescriptor(
      navigator,
      "platform"
    ) as PropertyDescriptor | undefined;
    Object.defineProperty(navigator, "platform", {
      configurable: true,
      value: platform,
    });
  }

  afterEach(() => {
    if (platformDescriptor) {
      Object.defineProperty(navigator, "platform", platformDescriptor);
    } else {
      Reflect.deleteProperty(navigator as unknown as object, "platform");
    }
    platformDescriptor = undefined;
    dashboardContentStateForRoute.value = null;
  });

  function renderEmpty() {
    dashboardContentStateForRoute.value = DashboardContentState.Empty;
    return render(<DashboardPage />);
  }

  it("offers the macOS installer with the approved description", async () => {
    stubPlatform("MacIntel");

    renderEmpty();

    expect(
      await screen.findByRole("link", { name: MAC_INSTALL_NAME })
    ).toHaveAttribute("href", expect.stringContaining(".dmg"));
    expect(screen.getByText(DESKTOP_DOWNLOAD_DESCRIPTION)).toBeDefined();
  });

  it("gives a platform with no installer the gap arm and a working exit", async () => {
    stubPlatform("Win32");

    renderEmpty();

    expect(await screen.findByText(WINDOWS_GAP_HEADLINE)).toBeDefined();
    const releasePage = screen.getByRole("link", { name: RELEASE_PAGE_NAME });
    expect(releasePage).toHaveAttribute(
      "href",
      "https://github.com/closedloop-ai/closedloop-ai/releases/tag/desktop-latest"
    );
    expect(screen.queryByRole("link", { name: MAC_INSTALL_NAME })).toBeNull();
  });

  it("offers the download to a dormant org too", async () => {
    stubPlatform("MacIntel");
    dashboardContentStateForRoute.value = DashboardContentState.Quiet;

    render(<DashboardPage />);

    expect(
      await screen.findByRole("link", { name: MAC_INSTALL_NAME })
    ).toHaveAttribute("href", expect.stringContaining(".dmg"));
    expect(screen.getByText(DESKTOP_DOWNLOAD_DESCRIPTION)).toBeDefined();
  });
});
