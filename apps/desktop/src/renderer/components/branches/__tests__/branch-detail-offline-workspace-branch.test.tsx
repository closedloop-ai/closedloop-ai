import {
  type BranchPageDetail,
  BranchStatus,
} from "@repo/api/src/types/branch";
import { BranchBackLabel } from "@repo/app/branches/lib/branch-back-href";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { onlineManager } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import {
  DESKTOP_LOCAL_READ_REASON_COPY,
  DesktopLocalReadReason,
} from "../../../shared-agent-sessions/desktop-app-core-mode";
import { DesktopAppCoreProvider } from "../../../shared-agent-sessions/desktop-app-core-provider";
import type { DesktopAuthState } from "../../../types/desktop-api";
import { BranchDetailView } from "../branch-detail-view";

const CLOUD_BRANCH_ID = "0197f3a1-2b4c-7d8e-9f01-23456789abcd";
const BRANCH_NAME = "feature/offline-read";
const AUTHENTICATED: DesktopAuthState = {
  status: DesktopAuthStatus.Authenticated,
  userId: "user-1",
  organizationId: "org-1",
};
const OFFLINE_DESCRIPTION = `${DESKTOP_LOCAL_READ_REASON_COPY[DesktopLocalReadReason.Offline]} Showing the data stored on this device, which doesn't include this branch.`;

const originalDesktopApi = Object.getOwnPropertyDescriptor(
  window,
  "desktopApi"
);
let restoreOnline: (() => void) | null = null;

function cloudDetail(): BranchPageDetail {
  return {
    id: CLOUD_BRANCH_ID,
    branchName: BRANCH_NAME,
    baseBranch: "main",
    repoFullName: "owner/repo",
    owner: "alice",
    status: BranchStatus.Open,
    prNumber: null,
    prTitle: null,
    prState: null,
    prUrl: null,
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
    sessionIds: [],
    prBody: null,
    prBodyHtmlUrl: null,
    headSha: null,
    mergeCommitSha: null,
    mergedAt: null,
    closedAt: null,
    openedAt: null,
    commits: [],
    sessions: [],
    mergedTrace: [],
    leadTime: { firstActivityT: null, lastActivityT: null, idleSpans: [] },
    linkedPrNumbers: [],
    linkedArtifacts: [],
  };
}

function jsonBridgeResult(data: unknown) {
  return {
    kind: "response" as const,
    status: 200,
    statusText: "OK",
    headers: [["content-type", "application/json"]] as [string, string][],
    bodyText: JSON.stringify({ success: true, data }),
  };
}

function setupDesktopApi() {
  const localDetail = vi.fn(async () => null);
  const cloudApiFetch = vi.fn(async ({ path }: { path: string }) =>
    path.includes(`/branches/${CLOUD_BRANCH_ID}`) && !path.includes("/comments")
      ? jsonBridgeResult(cloudDetail())
      : jsonBridgeResult({})
  );
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      getDesktopAuthState: vi.fn(() => Promise.resolve(AUTHENTICATED)),
      onDesktopAuthStateChanged: vi.fn(() => () => undefined),
      cloudApiFetch,
      agentSessionsApi: {
        analytics: vi.fn(async () => ({})),
        detail: vi.fn(async () => null),
        list: vi.fn(async () => ({ items: [], total: 0 })),
        usage: vi.fn(async () => null),
      },
      branchesApi: {
        list: vi.fn(async () => ({ items: [], total: 0 })),
        detail: localDetail,
        trace: vi.fn(async () => []),
        analytics: vi.fn(async () => ({})),
        usage: vi.fn(async () => ({})),
      },
    },
  });
  return { cloudApiFetch, localDetail };
}

function forceOnline(value: boolean): () => void {
  const original = Object.getOwnPropertyDescriptor(window.navigator, "onLine");
  Object.defineProperty(window.navigator, "onLine", {
    configurable: true,
    value,
  });
  return () => {
    if (original) {
      Object.defineProperty(window.navigator, "onLine", original);
    } else {
      Reflect.deleteProperty(window.navigator, "onLine");
    }
  };
}

function goOffline() {
  act(() => {
    onlineManager.setOnline(false);
    restoreOnline?.();
    restoreOnline = forceOnline(false);
    window.dispatchEvent(new Event("offline"));
  });
}

function renderDetail(enabledFlags?: readonly string[]) {
  const navigation = createMemoryNavigation({
    initialPath: `/branches/${CLOUD_BRANCH_ID}`,
  });
  const view = (
    <DesktopAppCoreProvider>
      <BranchDetailView
        backHref="/branches"
        backLabel={BranchBackLabel.Branches}
        branchId={CLOUD_BRANCH_ID}
      />
    </DesktopAppCoreProvider>
  );
  return render(
    <NavigationProvider adapter={navigation.adapter}>
      {enabledFlags ? (
        <FeatureFlagAdapterProvider
          adapter={createStaticFeatureFlagAdapter({
            enabledFlags: [...enabledFlags],
          })}
        >
          {view}
        </FeatureFlagAdapterProvider>
      ) : (
        view
      )}
    </NavigationProvider>
  );
}

afterEach(() => {
  onlineManager.setOnline(true);
  restoreOnline?.();
  restoreOnline = null;
  vi.restoreAllMocks();
  if (originalDesktopApi) {
    Object.defineProperty(window, "desktopApi", originalDesktopApi);
  } else {
    Reflect.deleteProperty(window, "desktopApi");
  }
});

describe("BranchDetailView offline with a workspace branch open", () => {
  it("says where the branch is instead of reporting it missing", async () => {
    restoreOnline = forceOnline(true);
    const { localDetail } = setupDesktopApi();
    renderDetail();

    expect(
      await screen.findByRole("heading", { name: BRANCH_NAME })
    ).toBeDefined();

    goOffline();

    expect(
      await screen.findByText("This branch is in your workspace")
    ).toBeDefined();
    expect(screen.getByText(OFFLINE_DESCRIPTION)).toBeDefined();
    expect(screen.queryByText("Branch not found")).toBeNull();
    await waitFor(() => expect(localDetail).not.toHaveBeenCalled());
  });

  it("keeps saying it with the shared-shell key forced on", async () => {
    restoreOnline = forceOnline(true);
    setupDesktopApi();
    renderDetail([]);
    expect(
      await screen.findByRole("heading", { name: BRANCH_NAME })
    ).toBeDefined();

    goOffline();

    expect(
      await screen.findByText("This branch is in your workspace")
    ).toBeDefined();
    expect(screen.getByText(OFFLINE_DESCRIPTION)).toBeDefined();
    expect(screen.queryAllByRole("tab")).toHaveLength(0);
  });
});
