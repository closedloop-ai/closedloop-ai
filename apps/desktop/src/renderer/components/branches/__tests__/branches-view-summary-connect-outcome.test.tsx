import {
  type BranchUsageSummary,
  BranchViewerScope,
} from "@repo/api/src/types/branch";
import { unavailableBranchTraceResult } from "@repo/api/src/types/branch-trace";
import { makeBranchAnalytics } from "@repo/app/branches/components/branch-analytics-fixtures";
import type { BranchesDataSource } from "@repo/app/branches/data-source/branches-data-source";
import type { GitHubConnectTarget } from "@repo/app/github/lib/github-connect-target";
import { fireEvent, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DesktopGitHubConnectSurface,
  desktopGitHubConnectMessage,
} from "../../../shared-branches/desktop-github-connect-copy";
import { DesktopGitHubConnectState } from "../use-desktop-github-connect";
import { renderView, wireRow } from "./test-helpers";

const { openGitHubConnectMock, useDesktopAuthMock } = vi.hoisted(() => ({
  openGitHubConnectMock: vi.fn(),
  useDesktopAuthMock: vi.fn(),
}));

vi.mock("../../../shared-agent-sessions/desktop-auth-provider", () => ({
  useDesktopAuth: useDesktopAuthMock,
}));
vi.mock(
  "@repo/app/github/hooks/use-github-integration",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@repo/app/github/hooks/use-github-integration")
    >()),
    useGitHubIntegrationStatus: () => ({ data: DISCONNECTED_STATUS }),
  })
);
vi.mock("@repo/app/branches/data-source/branches-live-bridge", () => ({
  BranchesLiveBridge: () => null,
}));
vi.mock("@repo/app/branches/components/branches-list-surface-v2", () => ({
  BranchesListSurfaceV2: ({
    githubConnect,
    githubConnectOutcome,
  }: {
    githubConnect?: GitHubConnectTarget;
    githubConnectOutcome?: ReactNode;
  }) => (
    <div>
      <button onClick={() => githubConnect?.onConnect?.()} type="button">
        {STRIP_CONNECT_TRIGGER_LABEL}
      </button>
      {githubConnectOutcome}
    </div>
  ),
}));

const DISCONNECTED_STATUS = {
  connected: false as const,
  githubDataConnection: {
    connected: false,
    sources: [],
    oauthRequiredReasons: [],
  },
};

const STRIP_CONNECT_TRIGGER_LABEL = "Strip connect";
const FAILED_OUTCOME =
  desktopGitHubConnectMessage(
    DesktopGitHubConnectState.Failed,
    DesktopGitHubConnectSurface.List
  )?.message ?? "";

const listMock = vi.fn();
const dataSource: BranchesDataSource = {
  scope: "local",
  list: listMock,
  detail: () => new Promise<never>(() => undefined),
  comments: () => new Promise<never>(() => undefined),
  trace: () => Promise.resolve(unavailableBranchTraceResult()),
  usage: () => new Promise<BranchUsageSummary>(() => undefined),
  analytics: () => Promise.resolve(makeBranchAnalytics()),
};

let desktopApiDescriptor: PropertyDescriptor | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  listMock.mockResolvedValue({
    items: [wireRow],
    total: 1,
    viewerScope: BranchViewerScope.Self,
  });
  openGitHubConnectMock.mockResolvedValue({ ok: false, reason: "open_failed" });
  useDesktopAuthMock.mockReturnValue({
    state: {
      status: "authenticated",
      userId: "user-1",
      organizationId: "org-1",
    },
    beginSignIn: vi.fn().mockResolvedValue({ ok: true }),
  });
  desktopApiDescriptor = Object.getOwnPropertyDescriptor(window, "desktopApi");
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: { openGitHubConnect: openGitHubConnectMock },
  });
});

afterEach(() => {
  if (desktopApiDescriptor) {
    Object.defineProperty(window, "desktopApi", desktopApiDescriptor);
  } else {
    Reflect.deleteProperty(window, "desktopApi");
  }
});

describe("BranchesView summary-strip connect outcome (ISS-12638)", () => {
  it("says nothing about a handoff the reader never made", async () => {
    renderView(dataSource);

    expect(
      await screen.findByRole("button", { name: STRIP_CONNECT_TRIGGER_LABEL })
    ).toBeDefined();
    expect(FAILED_OUTCOME.length).toBeGreaterThan(0);
    expect(screen.queryByText(FAILED_OUTCOME)).toBeNull();
  });

  it("reports a connect that could not be opened, on a list that drew", async () => {
    renderView(dataSource);

    fireEvent.click(
      await screen.findByRole("button", { name: STRIP_CONNECT_TRIGGER_LABEL })
    );

    expect(await screen.findByText(FAILED_OUTCOME)).toBeDefined();
  });
});
