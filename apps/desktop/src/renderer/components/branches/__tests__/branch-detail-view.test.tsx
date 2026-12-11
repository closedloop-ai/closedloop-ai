import {
  BranchCommentsState,
  type BranchPageDetail,
  BranchStatus,
} from "@repo/api/src/types/branch";
import {
  BranchAssociatedPullRequestCompletenessState,
  BranchAssociatedPullRequestProvenance,
  BranchAssociatedPullRequestSelectionReason,
} from "@repo/api/src/types/branch-associated-pull-request";
import {
  ChecksStatus,
  ReviewDecision,
} from "@repo/api/src/types/branch-checks";
import {
  BranchSelectedPullRequestChecksAvailability,
  BranchSelectedPullRequestChecksSummary,
} from "@repo/api/src/types/branch-selected-pull-request-checks";
import { GitHubPRState } from "@repo/api/src/types/github";
import {
  SelectedPullRequestChecksCompleteness,
  SelectedPullRequestChecksHistoryMode,
} from "@repo/api/src/types/selected-pull-request-checks-evidence";
import { BRANCH_COMMENTS_READ_FAILED } from "@repo/app/branches/components/comments/branch-comments-model";
import { ConnectGitHubIndicator } from "@repo/app/branches/components/connect-github-indicator";
import { BranchBackLabel } from "@repo/app/branches/lib/branch-back-href";
import { RelatedSessionsSection } from "@repo/app/documents/components/related-sessions-section";
import { RELATED_SESSIONS_SECTION_TITLE } from "@repo/app/documents/lib/related-sessions-labels";
import { GitHubConnectAction } from "@repo/app/github/lib/github-connect-action";
import { GITHUB_CONNECT_COPY } from "@repo/app/github/lib/github-connect-copy";
import type { ApiAdapter } from "@repo/app/shared/api/api-adapter";
import { ApiAdapterProvider } from "@repo/app/shared/api/provider";
import { AuthAdapterProvider } from "@repo/app/shared/auth/provider";
import { createStaticAuthAdapter } from "@repo/app/shared/auth/static-auth-adapter";
import { GatedMetricIndicatorVariant } from "@repo/app/shared/components/gated-metric-indicator";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import {
  ARTIFACT_DETAIL_TAB_LABELS,
  ArtifactDetailTab,
} from "@repo/app/shared/lib/artifact-detail-tab";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import {
  focusManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOCAL_BRANCH_READ } from "../../../../shared/shared-branches-contract";
import { createDesktopNavigation } from "../../../navigation/desktop-adapter";
import { BranchDetailView } from "../branch-detail-view";

const { beginSignInMock, openGitHubConnectMock, useDesktopAuthMock } =
  vi.hoisted(() => ({
    beginSignInMock: vi.fn(),
    openGitHubConnectMock: vi.fn(),
    useDesktopAuthMock: vi.fn(),
  }));

vi.mock("../../../shared-agent-sessions/desktop-auth-provider", () => ({
  useDesktopAuth: useDesktopAuthMock,
}));

const inertApiAdapter: ApiAdapter = {
  resolveApiOrigin: () => "http://test.local",
  fetch: () => Promise.reject(new Error("no remote REST API in tests")),
};
const CONNECT_GITHUB_BUTTON_NAME_PATTERN = /connect (?:to )?github/i;
const CONNECT_EXPLANATION =
  GITHUB_CONNECT_COPY[GitHubConnectAction.Connect].gatedMetricExplanation;

const OPEN_DIFF_BUTTON_NAME_PATTERN = /Open diff for/;
const PENDING_FILE_LIST_PATTERN =
  /File evidence is unavailable for pull request #\d+/i;
const SESSIONS_TAB_NAME =
  ARTIFACT_DETAIL_TAB_LABELS[ArtifactDetailTab.Sessions];
const BRANCH_DETAILS_TAB_NAME =
  ARTIFACT_DETAIL_TAB_LABELS[ArtifactDetailTab.Artifact];

let commentsStateForTest: BranchCommentsState =
  BranchCommentsState.UnsyncedUnknown;

function makeDetail(
  overrides: Partial<BranchPageDetail> = {}
): BranchPageDetail {
  return {
    id: "b-1",
    branchName: "feature/x",
    baseBranch: "main",
    repoFullName: "owner/repo",
    owner: "alice",
    status: BranchStatus.Open,
    prNumber: 42,
    prTitle: "Add x",
    prState: GitHubPRState.Open,
    prUrl: "https://github.com/owner/repo/pull/42",
    multiPrWarning: false,
    checksStatus: null,
    checksPassed: null,
    checksTotal: null,
    reviewDecision: null,
    ahead: null,
    behind: null,
    additions: null,
    deletions: null,
    filesChanged: null,
    estimatedCostUsd: null,
    lastActivityAt: "2026-06-17T12:00:00.000Z",
    sessionIds: ["s1"],
    associatedPullRequests: {
      items: [selectedPullRequest()],
      selectedId: "owner/repo#42",
      selectionReason: BranchAssociatedPullRequestSelectionReason.Active,
      completeness: {
        state: BranchAssociatedPullRequestCompletenessState.Complete,
        reasons: [],
        provenance: BranchAssociatedPullRequestProvenance.PersistedCloud,
      },
    },
    selectedPullRequest: {
      ...selectedPullRequest(),
      body: "Body",
      reviewDecision: overrides.reviewDecision ?? null,
      baseRefName: "main",
      authorLogin: "octocat",
      headRefOid: "a".repeat(40),
      mergeCommitSha: null,
      changedFiles: null,
      additions: null,
      deletions: null,
    },
    prBody: "Body",
    prBodyHtmlUrl: "https://github.com/owner/repo/pull/42",
    headSha: null,
    mergeCommitSha: null,
    mergedAt: null,
    closedAt: null,
    openedAt: null,
    commits: [],
    sessions: [
      {
        sessionId: "s1",
        slug: null,
        name: "Session one",
        harness: "claude",
        startedAt: "2026-06-17T10:00:00.000Z",
        endedAt: "2026-06-17T11:00:00.000Z",
        isPrimary: true,
        estimatedCostUsd: 1.23,
        inputTokens: 100,
        outputTokens: 200,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        ownerUserName: "Session one owner",
      },
    ],
    mergedTrace: [{ type: "end", sessionId: "s1", text: "done" }],
    leadTime: { firstActivityT: null, lastActivityT: null, idleSpans: [] },
    linkedPrNumbers: [42],
    linkedArtifacts: [],
    ...overrides,
  };
}

function installDesktopApi(detail: () => Promise<BranchPageDetail | null>): {
  detail: ReturnType<typeof vi.fn>;
} {
  const detailMock = vi.fn(detail);
  vi.spyOn(globalThis, "fetch").mockResolvedValue({
    ok: true,
    json: () =>
      Promise.resolve({
        branchId: "b-1",
        state: commentsStateForTest,
        comments: [],
        budget: {
          maxComments: 100,
          pageSize: 50,
          maxBodyBytes: 16_384,
          maxResponseBytes: 524_288,
          providerTruncated: false,
          responseTruncated: false,
          omittedComments: 0,
          bodyTruncatedCount: 0,
        },
        providerProofedAt: null,
        stale: false,
        mixedProjection: false,
        prNumber: 42,
        prUrl: "https://github.com/owner/repo/pull/42",
      }),
  } as Response);
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      branchesApi: {
        list: vi.fn(() =>
          Promise.resolve({ items: [], total: 0, viewerScope: "self" })
        ),
        detail: detailMock,
        trace: vi.fn(() => Promise.resolve([])),
        usage: vi.fn(() => Promise.resolve({})),
        analytics: vi.fn(() => Promise.resolve({})),
      },
      openGitHubConnect: openGitHubConnectMock,
    },
  });
  return { detail: detailMock };
}

function renderView(
  initialPath = "/branches/b-1",
  enabledFlags: readonly string[] = []
) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Number.POSITIVE_INFINITY },
    },
  });
  const flagAdapter = createStaticFeatureFlagAdapter({
    enabledFlags: [...enabledFlags],
  });
  const navigation = createMemoryNavigation({ initialPath });
  const result = render(
    <NavigationProvider adapter={navigation.adapter}>
      <QueryClientProvider client={queryClient}>
        <AuthAdapterProvider adapter={createStaticAuthAdapter()}>
          <ApiAdapterProvider adapter={inertApiAdapter}>
            <FeatureFlagAdapterProvider adapter={flagAdapter}>
              <BranchDetailView
                backHref="/branches"
                backLabel={BranchBackLabel.Branches}
                branchId="b-1"
              />
            </FeatureFlagAdapterProvider>
          </ApiAdapterProvider>
        </AuthAdapterProvider>
      </QueryClientProvider>
    </NavigationProvider>
  );
  return { ...result, navigation, queryClient };
}

function renderDesktopAdapterView() {
  const setHash = vi.fn();
  const navigation = createDesktopNavigation({
    getHash: () => "#/branches/b-1",
    onHashChange: () => () => undefined,
    setHash,
  });
  setHash.mockClear();
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Number.POSITIVE_INFINITY },
    },
  });
  render(
    <NavigationProvider adapter={navigation.adapter}>
      <QueryClientProvider client={queryClient}>
        <AuthAdapterProvider adapter={createStaticAuthAdapter()}>
          <ApiAdapterProvider adapter={inertApiAdapter}>
            <FeatureFlagAdapterProvider
              adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
            >
              <BranchDetailView
                backHref="/branches"
                backLabel={BranchBackLabel.Branches}
                branchId="b-1"
              />
            </FeatureFlagAdapterProvider>
          </ApiAdapterProvider>
        </AuthAdapterProvider>
      </QueryClientProvider>
    </NavigationProvider>
  );
  return { navigation, setHash };
}

afterEach(() => {
  focusManager.setFocused(undefined);
  vi.useRealTimers();
  commentsStateForTest = BranchCommentsState.UnsyncedUnknown;
  vi.restoreAllMocks();
});

beforeEach(() => {
  beginSignInMock.mockResolvedValue({ ok: true });
  openGitHubConnectMock.mockResolvedValue({
    ok: true,
    url: "http://localhost:3000/api/integrations/github?returnTo=%2Fbranches%2Fb-1",
  });
  useDesktopAuthMock.mockReturnValue({
    state: {
      status: "authenticated",
      userId: "user-1",
      organizationId: "org-1",
    },
    beginSignIn: beginSignInMock,
  });
});

describe("BranchDetailView", () => {
  it("mounts the data-source ancestry and renders the populated page", async () => {
    const { detail } = installDesktopApi(() => Promise.resolve(makeDetail()));
    renderView();

    expect(
      await screen.findByRole("tab", { name: BRANCH_DETAILS_TAB_NAME })
    ).toBeDefined();
    await waitFor(() =>
      expect(detail).toHaveBeenCalledWith({ id: "b-1", ...LOCAL_BRANCH_READ })
    );
  });

  it("links delivered artifacts through the authenticated desktop web origin", async () => {
    installDesktopApi(() =>
      Promise.resolve(makeDetail({ linkedArtifacts: [{ slug: "FEA-3595" }] }))
    );
    Object.assign(window.desktopApi, {
      getDesktopIdentity: vi.fn(() =>
        Promise.resolve({
          email: "ada@example.com",
          firstName: "Ada",
          lastName: "Lovelace",
          organizationId: "org-1",
          organizationName: "Acme",
          organizationSlug: "acme",
          userId: "user-1",
        })
      ),
      getSettings: vi.fn(() =>
        Promise.resolve({ webAppOrigin: "https://app.closedloop.test" })
      ),
    });

    const { navigation, setHash } = renderDesktopAdapterView();

    const link = await screen.findByRole("link", { name: "Issue FEA-3595" });
    expect(link.getAttribute("href")).toBe(
      "https://app.closedloop.test/acme/documents/FEA-3595"
    );
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noreferrer");
    fireEvent.click(link);
    expect(setHash).not.toHaveBeenCalled();
    navigation.dispose();
  });

  it("honors a ?tab=sessions-timeline deep-link and opens the Sessions tab (FEA-4259)", async () => {
    installDesktopApi(() => Promise.resolve(makeDetail()));
    renderView("/branches/b-1?tab=sessions-timeline");

    const sessionsTab = await screen.findByRole("tab", {
      name: SESSIONS_TAB_NAME,
    });
    expect(sessionsTab.getAttribute("aria-selected")).toBe("true");
    expect(
      screen
        .getByRole("tab", { name: BRANCH_DETAILS_TAB_NAME })
        .getAttribute("aria-selected")
    ).toBe("false");
  });

  it("syncs the tab when the ?tab= deep-link changes on a same-branch navigation after mount (FEA-4259)", async () => {
    installDesktopApi(() => Promise.resolve(makeDetail()));
    const { navigation } = renderView("/branches/b-1");

    const branchDetailsTab = await screen.findByRole("tab", {
      name: BRANCH_DETAILS_TAB_NAME,
    });
    expect(branchDetailsTab.getAttribute("aria-selected")).toBe("true");

    navigation.navigate("/branches/b-1?tab=sessions-timeline");
    await waitFor(() =>
      expect(
        screen
          .getByRole("tab", { name: SESSIONS_TAB_NAME })
          .getAttribute("aria-selected")
      ).toBe("true")
    );
    expect(
      screen
        .getByRole("tab", { name: BRANCH_DETAILS_TAB_NAME })
        .getAttribute("aria-selected")
    ).toBe("false");

    navigation.navigate("/branches/b-1");
    await waitFor(() =>
      expect(
        screen
          .getByRole("tab", { name: BRANCH_DETAILS_TAB_NAME })
          .getAttribute("aria-selected")
      ).toBe("true")
    );
    expect(
      screen
        .getByRole("tab", { name: SESSIONS_TAB_NAME })
        .getAttribute("aria-selected")
    ).toBe("false");
  });

  it("stays within one read through two idle minutes and one focus event", async () => {
    vi.useFakeTimers();
    focusManager.setFocused(true);
    const api = installDesktopApi(() => Promise.resolve(makeDetail()));
    const view = renderView();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
    });
    expect(api.detail).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_000);
    });
    act(() => focusManager.setFocused(false));
    act(() => focusManager.setFocused(true));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
    });
    expect(api.detail).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  it("uses the shared five-minute freshness policy without focus refetches", async () => {
    installDesktopApi(() => Promise.resolve(makeDetail()));
    const { queryClient } = renderView();

    expect(
      await screen.findByRole("tab", { name: BRANCH_DETAILS_TAB_NAME })
    ).toBeDefined();

    const query = queryClient
      .getQueryCache()
      .findAll({ queryKey: ["branches", "detail"] })
      .find((candidate) => candidate.state.data !== undefined);
    const options = query?.options as BranchQueryFreshnessOptions | undefined;
    expect(options?.staleTime).toBe(300_000);
    expect(options?.refetchOnWindowFocus).toBe(false);
  });

  it("resolves the shipped connect control through these locators", () => {
    render(
      <ConnectGitHubIndicator
        connect={{
          action: GitHubConnectAction.Connect,
          onConnect: () => undefined,
        }}
        variant={GatedMetricIndicatorVariant.Centered}
      />
    );

    expect(screen.getByText(CONNECT_EXPLANATION)).toBeDefined();
    expect(
      screen.getByRole("button", { name: CONNECT_GITHUB_BUTTON_NAME_PATTERN })
    ).toBeDefined();
  });

  it("offers no connect-GitHub control on a branch with no repo identity (ISS-11274)", async () => {
    installDesktopApi(() =>
      Promise.resolve(makeDetail({ repoFullName: null }))
    );
    renderView();

    expect(
      await screen.findByRole("tab", { name: BRANCH_DETAILS_TAB_NAME })
    ).toBeDefined();

    expect(screen.queryByText(CONNECT_EXPLANATION)).toBeNull();
    expect(
      screen.queryByRole("button", {
        name: CONNECT_GITHUB_BUTTON_NAME_PATTERN,
      })
    ).toBeNull();
    expect(
      screen.queryByRole("link", { name: CONNECT_GITHUB_BUTTON_NAME_PATTERN })
    ).toBeNull();
    expect(openGitHubConnectMock).not.toHaveBeenCalled();
  });

  it("renders cloud-hydrated review and checks in the visible detail panel", async () => {
    installDesktopApi(() =>
      Promise.resolve(
        makeDetail({
          checksPassed: 3,
          checksTotal: 3,
          checksStatus: ChecksStatus.Passing,
          reviewDecision: ReviewDecision.Approved,
          selectedPullRequestChecks: successfulChecks(),
        })
      )
    );
    vi.spyOn(globalThis, "fetch").mockImplementation((url) => {
      const href = String(url);
      if (href.includes("/api/gateway/git/pr/reviews?")) {
        return Promise.resolve(jsonResponse(403, { error: "not connected" }));
      }
      return Promise.resolve(
        jsonResponse(200, {
          branchId: "b-1",
          state: commentsStateForTest,
          comments: [],
          budget: {
            maxComments: 100,
            pageSize: 50,
            maxBodyBytes: 16_384,
            maxResponseBytes: 524_288,
            providerTruncated: false,
            responseTruncated: false,
            omittedComments: 0,
            bodyTruncatedCount: 0,
          },
          providerProofedAt: null,
          stale: false,
          mixedProjection: false,
          repositoryFullName: "owner/repo",
          prNumber: 42,
          prUrl: "https://github.com/owner/repo/pull/42",
        })
      );
    });

    renderView();

    expect(await screen.findByText("Checks & review")).toBeDefined();
    expect(await screen.findByText("Approved")).toBeDefined();
    expect(await screen.findByText("3/3 passing")).toBeDefined();
  });

  it("shows a skeleton while the detail read is pending", async () => {
    installDesktopApi(() => new Promise<BranchPageDetail>(() => undefined));
    const { container } = renderView();

    await waitFor(() =>
      expect(container.querySelector('[data-slot="skeleton"]')).not.toBeNull()
    );
  });

  it("renders the not-found state for missing local branches", async () => {
    installDesktopApi(() => Promise.resolve(null));

    renderView();

    expect(await screen.findByText("Branch not found")).toBeDefined();
    expect(screen.queryByText("Branch provider unavailable")).toBeNull();
  });

  it("renders desktop comments as unavailable instead of calling the local gh gateway", async () => {
    installDesktopApi(() => Promise.resolve(makeDetail()));

    renderView();

    expect(
      await screen.findByRole("button", { name: "Hide comments rail" })
    ).toBeDefined();
    expect(await screen.findByText(BRANCH_COMMENTS_READ_FAILED)).toBeDefined();
    expect(
      vi
        .mocked(globalThis.fetch)
        .mock.calls.some(([url]) => String(url).includes("/api/gateway/"))
    ).toBe(false);
  });

  it("does not mount local gateway live file overlays on desktop detail", async () => {
    installDesktopApi(() => Promise.resolve(makeDetail()));

    renderView();

    expect(await screen.findByText(FILES_CHANGED_PATTERN)).toBeDefined();
    expect(await screen.findByText(PENDING_FILE_LIST_PATTERN)).toBeDefined();
    expect(screen.queryByLabelText(OPEN_DIFF_BUTTON_NAME_PATTERN)).toBeNull();
    expect(
      vi
        .mocked(globalThis.fetch)
        .mock.calls.some(([url]) =>
          String(url).includes("/api/gateway/git/pr/")
        )
    ).toBe(false);
  });

  it("never composes Related Sessions (ISS-7235 AC1)", async () => {
    installDesktopApi(() =>
      Promise.resolve(
        makeDetail({ artifactId: "01a01b91-2d88-755a-9864-39e82e304b20" })
      )
    );

    const { unmount } = renderView("/branches/b-1", []);

    expect(
      await screen.findByRole("tab", { name: BRANCH_DETAILS_TAB_NAME })
    ).toBeDefined();
    expect(screen.queryByText(RELATED_SESSIONS_SECTION_TITLE)).toBeNull();
    unmount();

    render(
      <QueryClientProvider client={new QueryClient()}>
        <AuthAdapterProvider adapter={createStaticAuthAdapter()}>
          <ApiAdapterProvider adapter={inertApiAdapter}>
            <FeatureFlagAdapterProvider
              adapter={createStaticFeatureFlagAdapter({
                enabledFlags: [],
              })}
            >
              <RelatedSessionsSection artifactId="01a01b91-2d88-755a-9864-39e82e304b20" />
            </FeatureFlagAdapterProvider>
          </ApiAdapterProvider>
        </AuthAdapterProvider>
      </QueryClientProvider>
    );
    expect(screen.getByText(RELATED_SESSIONS_SECTION_TITLE)).toBeDefined();
  });
});

function jsonResponse(status: number, body: unknown): Response {
  const text = JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(text),
  } as Response;
}

type BranchQueryFreshnessOptions = {
  refetchOnWindowFocus?: unknown;
  staleTime?: unknown;
};

const FILES_CHANGED_PATTERN = /^Files changed$/i;

function successfulChecks(): BranchPageDetail["selectedPullRequestChecks"] {
  return {
    status: BranchSelectedPullRequestChecksAvailability.Available,
    value: {
      identity: {
        githubId: "42",
        repositoryFullName: "owner/repo",
        number: 42,
        url: "https://github.com/owner/repo/pull/42",
      },
      revision: { headSha: "a".repeat(40) },
      checks: [],
      counts: {
        providerExpected: 3,
        providerReturned: 3,
        normalizedAttempts: 3,
        emitted: 3,
        total: 3,
        successful: 3,
        failing: 0,
        pending: 0,
        neutral: 0,
      },
      pagination: {
        pageSize: 100,
        pagesFetched: 1,
        acquisitionMaximum: 1000,
        reachedAcquisitionMaximum: false,
      },
      history: {
        mode: SelectedPullRequestChecksHistoryMode.LatestPerSourceFromProviderRollup,
        providerLimit: null,
        rawAttempts: 3,
        emittedSources: 3,
      },
      coverage: {
        completeness: SelectedPullRequestChecksCompleteness.Complete,
        reasons: [],
      },
      summary: BranchSelectedPullRequestChecksSummary.Successful,
    },
  };
}

function selectedPullRequest() {
  return {
    id: "owner/repo#42",
    repositoryFullName: "owner/repo",
    number: 42,
    title: "Add x",
    url: "https://github.com/owner/repo/pull/42",
    state: GitHubPRState.Open,
    isDraft: false,
    reviewDecision: null,
    openedAt: null,
    closedAt: null,
    mergedAt: null,
  };
}
