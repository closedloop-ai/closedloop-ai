import { AgentComponentInvocationAnchorKind } from "@repo/api/src/types/agent-component-invocation";
import type {
  AgentSessionAnalytics,
  AgentSessionDetail,
  AgentSessionListResponse,
  AgentSessionUsageSummary,
} from "@repo/api/src/types/agent-session";
import type { DesktopIdentity } from "@repo/api/src/types/desktop-identity";
import { DocumentType } from "@repo/api/src/types/document";
import {
  OnboardingAnalyticsEvent,
  OnboardingAnalyticsPageName,
  OnboardingAnalyticsProperty,
} from "@repo/api/src/types/onboarding-analytics";
import { ReadInitiator } from "@repo/api/src/types/read-initiator";
import {
  ArtifactRefMethod,
  ArtifactRefTargetKind,
} from "@repo/api/src/types/session-artifact-link";
import { Surface } from "@repo/api/src/types/surface-analytics";
import { SESSION_OTHER_REPOSITORIES_PROPERTY_LABEL } from "@repo/app/agents/components/detail/session-property-labels";
import { DetailsFieldId } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-design-model";
import { DETAILS_TAB_ASSOCIATED_TITLE } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-sections";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { TRACE_PREFIX_COUNTED_NOTE } from "@repo/app/shared/lib/trace-truncation-copy";
import { SurfaceAnalyticsProvider } from "@repo/app/shared/observability/surface-analytics-context";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { projectLocalLinkedArtifacts } from "../../../../main/session/local-linked-artifacts";
import {
  DEFAULT_WEB_APP_ORIGIN,
  DesktopAuthStatus,
} from "../../../../shared/contracts";
import { setupContainerWidthStub } from "../../../__tests__/container-width-fixture";
import { DesktopAppCoreProvider } from "../../../shared-agent-sessions/desktop-app-core-provider";
import { SessionDetailView } from "../SessionDetailView";
import { sessionDetail } from "./fixtures/session-detail-fixture";

const { searchParamsMock } = vi.hoisted(() => ({ searchParamsMock: vi.fn() }));

vi.mock("@repo/navigation/use-search-params-value", () => ({
  useSearchParamsValue: searchParamsMock,
}));

const MERGED_PR_LINK_NAME = /#1686 Complete local details Merged/;
const JUMP_TO_FAILURES_NAME = /jump to failures & limits/i;
const JUMP_TO_ACTIVITY_BUCKET_NAME = /jump to activity bucket/i;
const PERCENT_STYLE_VALUE_REGEX = /\d+(?:\.\d+)?%/;
const SHOW_COMMENTS_BUTTON_NAME = /show comments panel/i;
const TRACE_COMMENTS_PATH_PATTERN = /\/trace-comments(?:\?|$)/;
const UNIFIED_SESSION_COMMENTS_PATH_PATTERN =
  /^\/artifacts\/anchored-session\/comments(?:\?|$)/;
const LINKED_ARTIFACT_SLUG_RE = /ISS-4544/;
/**
 * ISS-4688 / ISS-5131: the window of the legacy no-`wallClock` fixture and the
 * span both desktop Duration surfaces must render for it. Same 4h 54m as the web
 * parity fixtures (`e2e/helpers/session-duration-parity-fixtures.ts`), so the two
 * adapters are pinned to one number.
 */
const LEGACY_STARTED_AT = "2026-06-10T10:00:00.000Z";
const LEGACY_ENDED_AT = "2026-06-10T14:54:00.000Z";
const LEGACY_SPAN = "4h 54m";

const RUNNING_DURATION_ROW_PATTERN = /^\d+h \d+m$/;

const RETIRED_DURATION_SUB_FACTS = /active|waiting on you|idle|wall/i;

setupContainerWidthStub();

describe("Desktop SessionDetailView wrapper", () => {
  beforeEach(() => {
    searchParamsMock.mockReset();
    searchParamsMock.mockReturnValue(new URLSearchParams());
    installDesktopApi();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("mounts the shared shell directly on a Details deep link under the shared key", async () => {
    searchParamsMock.mockReturnValue(new URLSearchParams({ tab: "details" }));
    const { container } = render(
      withProviders(
        <FeatureFlagAdapterProvider
          adapter={createStaticFeatureFlagAdapter({
            enabledFlags: [],
          })}
        >
          <SessionDetailView backHref="/sessions" sessionId="pending-session" />
        </FeatureFlagAdapterProvider>
      )
    );
    expect(
      (await screen.findByRole("tab", { name: "Details" })).getAttribute(
        "aria-selected"
      )
    ).toBe("true");
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Session",
      "Details",
      "Activity",
    ]);
    expect(screen.queryByRole("tab", { name: "Artifact" })).toBeNull();
    expect(
      container.querySelector(
        `[data-details-field="${DetailsFieldId.Project}"]`
      )
    ).not.toBeNull();
  });

  it("threads a hash-query invocation anchor to the exact local trace row", async () => {
    searchParamsMock.mockReturnValue(
      new URLSearchParams({
        invocationAnchor: JSON.stringify({
          kind: AgentComponentInvocationAnchorKind.UserTurn,
          userTurnId: "desktop-turn-1",
        }),
      })
    );

    const { container } = renderSessionDetail("anchored-session");

    expect(await screen.findByText("Anchored prompt")).toBeDefined();
    expect(
      container.querySelector('[data-invocation-anchor-target="true"]')
        ?.textContent
    ).toContain("Anchored prompt");
  });

  // ISS-4793 / ISS-4898: the renderer still hosts no document detail routes, so
  // it never emits an IN-APP href for a linked artifact — the nav guard would
  // silently drop a click on an unmapped /issues/ one, making the pill a UI that
  // lies. ISS-4898 gives it an EXTERNAL destination instead, but only once BOTH
  // preconditions resolve: an org slug on the identity payload and a configured
  // web-app origin. Without a slug (an older server that omits
  // `organizationSlug`, or an identity fetch that has not settled) there is no
  // org-scoped URL to build and the pills must stay inert rather than link to a
  // path with a missing segment. The base desktop-api stub exposes no identity
  // bridge, which is exactly that state — the pill is present, so the
  // relationship is still surfaced, and it is not an anchor of any kind.
  it("keeps linked artifacts inert when no org slug is known", async () => {
    openOnDetailsTab();
    const { container } = renderLinkedArtifactsSessionDetail();

    expect(await screen.findByText("Linked Artifacts Session")).toBeDefined();

    expect(
      screen.getByRole("heading", { name: DETAILS_TAB_ASSOCIATED_TITLE })
    ).toBeDefined();
    expect(screen.getByText("ISS-4544")).toBeDefined();
    expect(screen.getByText("ISS-4544").closest("a")).toBeNull();
    expect(container.querySelectorAll("a[href*='/documents/']").length).toBe(0);
    expect(
      screen.queryByRole("link", { name: LINKED_ARTIFACT_SLUG_RE })
    ).toBeNull();
  });

  // ISS-4898 positive path: with an org slug on the identity payload AND a
  // resolved origin, the wrapper composes an ABSOLUTE web-app URL and the shared
  // row renders it as an external anchor — which is what the Electron
  // window-open handler turns into an OS-browser open. An in-app href here would
  // be dropped by the nav guard, so `target="_blank"` on an absolute URL is the
  // contract.
  it("links a linked artifact to the web app when an org slug is known", async () => {
    openOnDetailsTab();
    installDesktopIdentity("acme");

    renderLinkedArtifactsSessionDetail();

    expect(await screen.findByText("Linked Artifacts Session")).toBeDefined();

    const pill = await screen.findByRole("link", {
      name: LINKED_ARTIFACT_SLUG_RE,
    });
    expect(pill.getAttribute("href")).toBe(
      `${DEFAULT_WEB_APP_ORIGIN}/acme/documents/ISS-4544`
    );
    expect(pill.getAttribute("target")).toBe("_blank");
    expect(pill.getAttribute("rel")).toBe("noreferrer");
  });

  // ISS-5617: the same pill, on the same rendered screen, from the DESKTOP-LOCAL
  // producer's shape rather than the cloud's. Local mode never showed this row at
  // all — `mapDetail` populated no `linkedArtifacts`, so the shared row took its
  // `length === 0` branch and a run that listed its artifacts on web listed none
  // on the desktop.
  //
  // Asserted against the cloud-shaped case's OWN rendered href rather than a
  // constant: the two producers disagree on `id` (a UUID vs the slug), on `name`
  // (a title vs null) and on `linkedArtifactsTotal` (present vs omitted), and
  // checking each independently against a literal would let one drift while both
  // tests stayed green. Rendering both and comparing is what makes this a parity
  // assertion.
  it("renders the desktop-local producer's linked artifact as the same pill the cloud shape renders", async () => {
    openOnDetailsTab();
    installDesktopIdentity("acme");

    const cloudShaped = render(
      <DesktopAppCoreProvider>
        <NavigationProvider
          adapter={createMemoryNavigation({ initialPath: "/sessions" }).adapter}
        >
          <SessionDetailView
            backHref="/sessions"
            sessionId="linked-artifacts-session"
          />
        </NavigationProvider>
      </DesktopAppCoreProvider>
    );
    expect(await screen.findByText("Linked Artifacts Session")).toBeDefined();
    const cloudHref = (
      await screen.findByRole("link", { name: LINKED_ARTIFACT_SLUG_RE })
    ).getAttribute("href");
    cloudShaped.unmount();

    render(
      <DesktopAppCoreProvider>
        <NavigationProvider
          adapter={createMemoryNavigation({ initialPath: "/sessions" }).adapter}
        >
          <SessionDetailView
            backHref="/sessions"
            sessionId="local-linked-artifacts-session"
          />
        </NavigationProvider>
      </DesktopAppCoreProvider>
    );
    expect(
      await screen.findByText("Local Linked Artifacts Session")
    ).toBeDefined();

    // The row exists at all — the whole defect was that it did not.
    expect(
      screen.getByRole("heading", { name: DETAILS_TAB_ASSOCIATED_TITLE })
    ).toBeDefined();
    const localPill = await screen.findByRole("link", {
      name: LINKED_ARTIFACT_SLUG_RE,
    });
    expect(localPill.getAttribute("href")).toBe(cloudHref);
    expect(localPill.getAttribute("target")).toBe("_blank");
  });

  // ISS-4898 (whitlockk + codex review): the org slug is not the only precondition.
  // A pending or FAILED settings read leaves the configured web-app origin
  // unknown, and guessing production there is how a stage org slug ended up in
  // an allowlisted production URL. With the slug known but the origin
  // unresolved, the pill must stay an inert label.
  it("keeps linked artifacts inert when the settings read cannot resolve an origin", async () => {
    openOnDetailsTab();
    installDesktopIdentity("acme");
    Object.assign(window.desktopApi, {
      getSettings: vi.fn(() => Promise.reject(new Error("settings ipc down"))),
    });

    const { container } = renderLinkedArtifactsSessionDetail();

    expect(await screen.findByText("Linked Artifacts Session")).toBeDefined();

    expect(screen.getByText("ISS-4544")).toBeDefined();
    expect(screen.getByText("ISS-4544").closest("a")).toBeNull();
    expect(container.querySelectorAll("a[href*='/documents/']").length).toBe(0);
    expect(
      screen.queryByRole("link", { name: LINKED_ARTIFACT_SLUG_RE })
    ).toBeNull();
  });

  it("renders local pending and blocked details without unsupported write surfaces", async () => {
    openOnDetailsTab();
    const { rerender } = renderSessionDetail("pending-session");

    expect(await screen.findByText("Pending Session")).toBeDefined();
    expect(detailsFieldValueText(DetailsFieldId.Repository)).toBe(
      "closedloop-ai/closedloop-ai"
    );
    expect(detailsFieldValueText(DetailsFieldId.Cost)).toBe("$0.01");
    expect(
      screen.getByText("feat/fea-1943-session-details-local-data")
    ).toBeDefined();
    expect(screen.queryByText("Compute target")).toBeNull();
    expect(screen.queryByText("Worktree")).toBeNull();
    expect(screen.queryByText("Base branch")).toBeNull();
    expect(screen.queryByText("Source artifact")).toBeNull();
    expect(screen.queryByText("Source loop")).toBeNull();
    expect(screen.queryByText("Files changed")).toBeNull();
    expect(screen.queryByText("Local Desktop")).toBeNull();
    expect(screen.queryByText("/tmp/closedloop-ai")).toBeNull();
    expect(
      screen.getByRole("link", { name: MERGED_PR_LINK_NAME })
    ).toBeDefined();
    expect(screen.queryByText("+12")).toBeNull();
    expect(screen.queryByText("-2")).toBeNull();
    expect(durationRowText()).toMatch(RUNNING_DURATION_ROW_PATTERN);
    expect(durationRowText()).not.toMatch(RETIRED_DURATION_SUB_FACTS);
    expect(detailsFieldValueText(DetailsFieldId.InputTokens)).toBe("10");
    expect(detailsFieldValueText(DetailsFieldId.OutputTokens)).toBe("20");
    expect(detailsFieldValueText(DetailsFieldId.CacheReadTokens)).toBe("3");
    expect(detailsFieldValueText(DetailsFieldId.CacheWriteTokens)).toBe("4");
    expect(autonomyRowText()).toBe("High autonomy | 82/100");

    rerender(
      withProviders(
        <SessionDetailView backHref="/sessions" sessionId="blocked-session" />
      )
    );

    expect(await screen.findByText("Blocked Session")).toBeDefined();

    expect(window.desktopApi.agentSessionsApi.detail).toHaveBeenCalledWith(
      "pending-session",
      { readInitiator: ReadInitiator.User }
    );
    expect(window.desktopApi.agentSessionsApi.detail).toHaveBeenCalledWith(
      "blocked-session",
      { readInitiator: ReadInitiator.User }
    );
  });

  it("renders a red failures and limits marker from desktop-visible throttles", async () => {
    renderSessionDetail("throttled-session");

    expect(await screen.findByRole("heading", { name: "Throttled Session" }));
    expect(screen.getByText("Session Timeline")).toBeDefined();
    expect(screen.getByText("Session Trace")).toBeDefined();

    const limitMarkers = screen.getAllByRole("button", {
      name: JUMP_TO_FAILURES_NAME,
    });
    expect(
      limitMarkers.some((marker) => marker.className.includes("d-r"))
    ).toBe(true);
    expect(window.desktopApi.agentSessionsApi.detail).toHaveBeenCalledWith(
      "throttled-session",
      { readInitiator: ReadInitiator.User }
    );
  });

  it("moves the shared session timeline tracker on the first clicked bucket", async () => {
    renderSessionDetail("throttled-session");

    expect(await screen.findByRole("heading", { name: "Throttled Session" }));

    const bucketButtons = screen.getAllByRole("button", {
      name: JUMP_TO_ACTIVITY_BUCKET_NAME,
    });
    expect(bucketButtons.length).toBeGreaterThan(1);

    fireEvent.click(bucketButtons[1]!);

    expect(
      document.querySelector<HTMLElement>(".sd3-bars2-wrap .tl-here")?.style
        .left
    ).toMatch(PERCENT_STYLE_VALUE_REGEX);
  });

  it("replaces the legacy comments rail with the unified pane under the shell key", async () => {
    render(
      withProviders(
        <FeatureFlagAdapterProvider
          adapter={createStaticFeatureFlagAdapter({
            enabledFlags: [],
          })}
        >
          <SessionDetailView
            backHref="/sessions"
            sessionId="anchored-session"
          />
        </FeatureFlagAdapterProvider>
      )
    );

    expect(await screen.findByText("Anchored prompt")).toBeDefined();
    await waitFor(() =>
      expect(window.desktopApi.cloudApiFetch).toHaveBeenCalledWith(
        expect.objectContaining({
          method: "GET",
          path: expect.stringMatching(UNIFIED_SESSION_COMMENTS_PATH_PATTERN),
        })
      )
    );
    expect(window.desktopApi.cloudApiFetch).not.toHaveBeenCalledWith(
      expect.objectContaining({
        path: expect.stringMatching(TRACE_COMMENTS_PATH_PATTERN),
      })
    );
    expect(document.querySelector(".sd3-cmts")).toBeNull();
    expect(
      screen.queryByRole("button", { name: SHOW_COMMENTS_BUTTON_NAME })
    ).toBeNull();
  });

  it("leads the Duration row with the session's own span, matching the list cell, for a legacy session carrying no wallClock", async () => {
    openOnDetailsTab();
    renderSessionDetail("legacy-no-wallclock-session");

    await waitFor(() => expect(durationRowText()).not.toBe(""));

    expect(durationRowText()).toContain(LEGACY_SPAN);
    expect(durationRowText()).not.toMatch(RETIRED_DURATION_SUB_FACTS);
  });

  it("qualifies a prefix-counted Autonomy row on the desktop shell", async () => {
    openOnDetailsTab();
    renderSessionDetail("prefix-counted-session");

    await waitFor(() => expect(autonomyRowText()).toContain("82/100"));

    expect(autonomyRowText()).toContain("82/100");
    expect(autonomyRowText()).toContain(TRACE_PREFIX_COUNTED_NOTE);
  });

  it("leaves the Autonomy row unqualified when the read was complete", async () => {
    openOnDetailsTab();
    renderSessionDetail("pending-session");

    await waitFor(() => expect(autonomyRowText()).toContain("82/100"));

    expect(autonomyRowText()).toContain("82/100");
    expect(autonomyRowText()).not.toContain(TRACE_PREFIX_COUNTED_NOTE);
  });

  it("leaves the Autonomy row unqualified when only the raw-event read was cut", async () => {
    openOnDetailsTab();
    renderSessionDetail("whole-run-scalars-session");

    await waitFor(() => expect(autonomyRowText()).toContain("82/100"));

    expect(autonomyRowText()).toContain("82/100");
    expect(autonomyRowText()).not.toContain(TRACE_PREFIX_COUNTED_NOTE);
  });

  it("renders the session's untracked repositories as the shared row", async () => {
    openOnDetailsTab();
    renderSessionDetail("untracked-repositories-session");

    await waitFor(() =>
      expect(
        document.querySelector(
          `[data-details-field="${DetailsFieldId.OtherRepositories}"]`
        )
      ).not.toBeNull()
    );

    expect(
      screen.getByText(SESSION_OTHER_REPOSITORIES_PROPERTY_LABEL)
    ).toBeDefined();
    const link = screen.getByRole("link", {
      name: "prisma/prisma-engines #5860",
    });
    expect(link.getAttribute("href")).toBe(
      "https://github.com/prisma/prisma-engines/pull/5860"
    );
  });
});

function legacyNoWallClockSession(): AgentSessionDetail {
  return sessionDetail({
    id: "legacy-no-wallclock-session",
    name: "Legacy No WallClock Session",
    overrides: {
      activeAgent: null,
      endedAt: new Date(LEGACY_ENDED_AT),
      lastActivityAt: new Date("2026-06-16T09:00:00.000Z"),
      startedAt: new Date(LEGACY_STARTED_AT),
      updatedAt: new Date("2026-06-16T09:30:00.000Z"),
      waitingUser: null,
      wallClock: null,
    },
    status: "inactive",
  });
}

function renderSessionDetail(sessionId: string) {
  return render(
    withProviders(
      <SessionDetailView backHref="/sessions" sessionId={sessionId} />
    )
  );
}

describe("session_detail page_viewed wiring (ISS-10502)", () => {
  beforeEach(() => {
    searchParamsMock.mockReset();
    searchParamsMock.mockReturnValue(new URLSearchParams());
    installDesktopApi();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("emits page_viewed[session_detail] once the detail read succeeds", async () => {
    const capture = vi.fn();
    render(
      <SurfaceAnalyticsProvider capture={capture} surface={Surface.Desktop}>
        {withProviders(
          <SessionDetailView backHref="/sessions" sessionId="pending-session" />
        )}
      </SurfaceAnalyticsProvider>
    );

    await screen.findByText("Pending Session");
    await waitFor(() => {
      expect(capture).toHaveBeenCalledWith(
        OnboardingAnalyticsEvent.PageViewed,
        expect.objectContaining({
          [OnboardingAnalyticsProperty.PageName]:
            OnboardingAnalyticsPageName.SessionDetail,
        })
      );
    });
    const pageViews = capture.mock.calls.filter(
      ([event]) => event === OnboardingAnalyticsEvent.PageViewed
    );
    expect(pageViews).toHaveLength(1);
  });
});

function withProviders(ui: React.ReactElement) {
  return (
    <DesktopAppCoreProvider>
      <NavigationProvider
        adapter={createMemoryNavigation({ initialPath: "/sessions" }).adapter}
      >
        {ui}
      </NavigationProvider>
    </DesktopAppCoreProvider>
  );
}

function installDesktopApi() {
  const details: Record<string, AgentSessionDetail> = {
    "anchored-session": sessionDetail({
      id: "anchored-session",
      name: "Anchored Session",
      overrides: {
        turnItems: [
          {
            _row: 0,
            actor: {
              color: "#000",
              human: "Ada",
              name: "Ada",
              sessionId: "anchored-session",
            },
            cum: 0,
            t: "2026-01-01T00:00:00.000Z",
            tMs: Date.parse("2026-01-01T00:00:00.000Z"),
            text: "Anchored prompt",
            transcriptIdentity: { userTurnId: "desktop-turn-1" },
            type: "prompt",
          },
        ],
      },
      status: "active",
    }),
    "blocked-session": sessionDetail({
      id: "blocked-session",
      name: "Blocked Session",
      status: "failed",
    }),
    "legacy-no-wallclock-session": legacyNoWallClockSession(),
    "pending-session": sessionDetail({
      id: "pending-session",
      name: "Pending Session",
      status: "active",
    }),
    "prefix-counted-session": sessionDetail({
      id: "prefix-counted-session",
      name: "Prefix Counted Session",
      overrides: {
        autonomyTruncated: true,
        eventsTruncated: true,
        steeringEpisodesTruncated: true,
      },
      status: "inactive",
    }),
    "whole-run-scalars-session": sessionDetail({
      id: "whole-run-scalars-session",
      name: "Whole Run Scalars Session",
      overrides: { eventsTruncated: true },
      status: "inactive",
    }),
    "linked-artifacts-session": sessionDetail({
      id: "linked-artifacts-session",
      name: "Linked Artifacts Session",
      overrides: {
        linkedArtifacts: [
          {
            documentType: DocumentType.Feature,
            id: "linked-iss-4544",
            name: "E2E: enable merge queue on main",
            role: "referenced",
            slug: "ISS-4544",
          },
        ],
        linkedArtifactsTotal: 1,
      },
      status: "active",
    }),
    "local-linked-artifacts-session": sessionDetail({
      id: "local-linked-artifacts-session",
      name: "Local Linked Artifacts Session",
      overrides: {
        linkedArtifacts: projectLocalLinkedArtifacts([
          {
            isPrimary: false,
            kind: ArtifactRefTargetKind.ClosedloopArtifact,
            method: ArtifactRefMethod.SlugInMessage,
            slug: "ISS-4544",
          },
        ]),
      },
      status: "active",
    }),
    "untracked-repositories-session": sessionDetail({
      id: "untracked-repositories-session",
      name: "Untracked Repositories Session",
      overrides: {
        untrackedRepositoryTargets: [
          {
            kind: ArtifactRefTargetKind.PullRequest,
            repositoryFullName: "prisma/prisma-engines",
            prNumber: 5860,
            url: "https://github.com/prisma/prisma-engines/pull/5860",
          },
        ],
      },
      status: "inactive",
    }),
    "throttled-session": sessionDetail({
      id: "throttled-session",
      name: "Throttled Session",
      overrides: {
        throttles: [
          {
            durMin: 5,
            t0: "12:08:00",
            t1: "12:13:00",
            tl: 1,
            x0: 50,
          },
        ],
        turnItems: throttledTurnItems("throttled-session"),
      },
      status: "failed",
    }),
  };

  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      agentSessionsApi: {
        analytics: vi.fn(async () => agentSessionAnalytics()),
        detail: vi.fn(async (id: string) => details[id] ?? null),
        list: vi.fn(async () => agentSessionList()),
        usage: vi.fn(async () => agentSessionUsage()),
      },
      db: {
        getSubAgents: vi.fn(),
        getTools: vi.fn(),
        getWorkflowData: vi.fn(),
      },
      getRuntimeStatus: vi.fn(() => new Promise(() => undefined)),
      cloudApiFetch: vi.fn((request: { path: string }) =>
        TRACE_COMMENTS_PATH_PATTERN.test(request.path)
          ? Promise.resolve(emptyCloudListResponse())
          : Promise.reject(
              new TypeError("The desktop cloud-API bridge is unavailable.")
            )
      ),
    },
  });
}

function throttledTurnItems(
  sessionId: string
): NonNullable<AgentSessionDetail["turnItems"]> {
  const agentActor = {
    color: "var(--primary)",
    harness: "codex",
    human: null,
    name: "gpt-test",
    sessionId,
  };
  const humanActor = {
    color: "hsl(210 65% 45%)",
    human: "Ada Lovelace",
    name: null,
    sessionId,
  };

  return [
    {
      _row: 0,
      actor: humanActor,
      cum: 0,
      t: "2026-01-01T00:01:00.000Z",
      tMs: Date.parse("2026-01-01T00:01:00.000Z"),
      text: "Investigate the desktop-visible throttle marker.",
      type: "prompt",
    },
    {
      _row: 1,
      actor: agentActor,
      cum: 0.01,
      model: "gpt-test",
      t: "2026-01-01T00:08:00.000Z",
      tMs: Date.parse("2026-01-01T00:08:00.000Z"),
      text: "The provider reported a temporary limit and the session resumed.",
      type: "say",
    },
    {
      text: "Session stopped after the limit evidence was captured.",
      type: "end",
    },
  ];
}

function agentSessionList(): AgentSessionListResponse {
  return {
    items: [],
    total: 0,
    viewerScope: "self",
  };
}

function agentSessionUsage(): AgentSessionUsageSummary {
  return {
    apiEstimatedCost: 0,
    byHarness: [],
    byModel: [],
    byRepository: [],
    byUser: [],
    earliestSessionAt: null,
    latestSessionAt: null,
    lastSyncTargets: [],
    subscriptionEstimatedCost: 0,
    totalCacheReadTokens: 0,
    totalCacheWriteTokens: 0,
    totalEstimatedCost: 0,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalSessions: 0,
    viewerScope: "self",
  };
}

function agentSessionAnalytics(): AgentSessionAnalytics {
  return {
    byAgentType: [],
    byProject: [],
    byRepository: [],
    byTool: [],
    viewerScope: "self",
  };
}

function durationRowText(): string {
  return detailsFieldValueText(DetailsFieldId.Duration);
}

function autonomyRowText(): string {
  return detailsFieldValueText(DetailsFieldId.Autonomy);
}

function detailsFieldValueText(field: DetailsFieldId): string {
  const row = document.querySelector(`[data-details-field="${field}"]`);
  const value = row?.children[1]?.cloneNode(true);
  if (!(value instanceof Element)) {
    return "";
  }
  for (const note of value.querySelectorAll(".sr-only")) {
    note.remove();
  }
  return (value.textContent ?? "").trim();
}

function openOnDetailsTab() {
  searchParamsMock.mockReturnValue(new URLSearchParams({ tab: "details" }));
}

function renderLinkedArtifactsSessionDetail() {
  return render(
    <DesktopAppCoreProvider>
      <NavigationProvider
        adapter={createMemoryNavigation({ initialPath: "/sessions" }).adapter}
      >
        <SessionDetailView
          backHref="/sessions"
          sessionId="linked-artifacts-session"
        />
      </NavigationProvider>
    </DesktopAppCoreProvider>
  );
}

function installDesktopIdentity(organizationSlug: string) {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const identity: DesktopIdentity = {
    email: "ada@example.com",
    firstName: "Ada",
    lastName: "Lovelace",
    organizationId: "org-1",
    organizationSlug,
    organizationName: "Acme",
    userId: "user-1",
  };
  Object.assign(window.desktopApi, {
    getDesktopAuthState: vi.fn(() =>
      Promise.resolve({
        organizationId: "org-1",
        status: DesktopAuthStatus.Authenticated,
        userId: "user-1",
      })
    ),
    getDesktopIdentity: vi.fn(() => Promise.resolve(identity)),
    getSettings: vi.fn(() =>
      Promise.resolve({ webAppOrigin: DEFAULT_WEB_APP_ORIGIN })
    ),
  });
}

function emptyCloudListResponse() {
  return {
    kind: "response" as const,
    status: 200,
    statusText: "OK",
    headers: [["content-type", "application/json"]] as [string, string][],
    bodyText: JSON.stringify({ success: true, data: [] }),
  };
}
