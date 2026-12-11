import {
  type BranchUsageSummary,
  BranchViewerScope,
} from "@repo/api/src/types/branch";
import { unavailableBranchTraceResult } from "@repo/api/src/types/branch-trace";
import { makeBranchAnalytics } from "@repo/app/branches/components/branch-analytics-fixtures";
import type { BranchesStallCta } from "@repo/app/branches/components/branches-stall-cta";
import type { BranchesDataSource } from "@repo/app/branches/data-source/branches-data-source";
import { fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listSurfacePageNounsNamedIn } from "../../../shared-branches/__tests__/connect-status-page-noun-fixture";
import {
  DesktopGitHubConnectSurface,
  desktopGitHubConnectMessage,
} from "../../../shared-branches/desktop-github-connect-copy";
import { DesktopGitHubConnectState } from "../use-desktop-github-connect";
import { renderView, wireRow } from "./test-helpers";

const { openGitHubConnectMock, useDesktopAuthMock, stallCtaMock } = vi.hoisted(
  () => ({
    openGitHubConnectMock: vi.fn(),
    useDesktopAuthMock: vi.fn(),
    stallCtaMock: vi.fn(),
  })
);

vi.mock("../../../shared-agent-sessions/desktop-auth-provider", () => ({
  useDesktopAuth: useDesktopAuthMock,
}));
vi.mock("@repo/app/branches/data-source/branches-live-bridge", () => ({
  BranchesLiveBridge: () => null,
}));
vi.mock("@repo/app/branches/components/branches-list-surface-v2", () => ({
  BranchesListSurfaceV2: ({ stallCta }: { stallCta?: BranchesStallCta }) => {
    stallCtaMock(stallCta);
    return (
      <div>
        <button
          onClick={() => stallCta?.githubConnect?.onConnect?.()}
          type="button"
        >
          {STALL_CONNECT_TRIGGER_LABEL}
        </button>
        {stallCta?.connectOutcome}
      </div>
    );
  },
}));

const STALL_CONNECT_TRIGGER_LABEL = "Stall connect";
const FAILED_OUTCOME =
  desktopGitHubConnectMessage(
    DesktopGitHubConnectState.Failed,
    DesktopGitHubConnectSurface.StalledList
  )?.message ?? "";
const POPULATED_LIST_FAILED_OUTCOME =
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

describe("BranchesView stalled-load connect outcome (ISS-11274)", () => {
  it("says nothing about a handoff the reader never made", async () => {
    renderView(dataSource);

    expect(
      await screen.findByRole("button", { name: STALL_CONNECT_TRIGGER_LABEL })
    ).toBeDefined();
    expect(screen.queryByText(FAILED_OUTCOME)).toBeNull();
  });

  it("reports a connect that could not be opened", async () => {
    renderView(dataSource);

    fireEvent.click(
      await screen.findByRole("button", { name: STALL_CONNECT_TRIGGER_LABEL })
    );

    expect(await screen.findByText(FAILED_OUTCOME)).toBeDefined();
  });

  it("reports it without naming a page, Branches included, and without claiming data is on screen", async () => {
    renderView(dataSource);

    fireEvent.click(
      await screen.findByRole("button", { name: STALL_CONNECT_TRIGGER_LABEL })
    );

    const rendered =
      (await screen.findByText(FAILED_OUTCOME)).textContent ?? "";

    expect(rendered.trim().length).toBeGreaterThan(0);
    expect(listSurfacePageNounsNamedIn(rendered)).toEqual([]);
    expect(POPULATED_LIST_FAILED_OUTCOME).not.toBe(FAILED_OUTCOME);
    expect(screen.queryByText(POPULATED_LIST_FAILED_OUTCOME)).toBeNull();
  });
});
