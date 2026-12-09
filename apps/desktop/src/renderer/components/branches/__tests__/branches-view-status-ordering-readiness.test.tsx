import type { BranchUsageSummary } from "@repo/api/src/types/branch";
import { BranchViewerScope } from "@repo/api/src/types/branch";
import { unavailableBranchTraceResult } from "@repo/api/src/types/branch-trace";
import { makeBranchAnalytics } from "@repo/app/branches/components/branch-analytics-fixtures";
import type { BranchesDataSource } from "@repo/app/branches/data-source/branches-data-source";
import type { FeatureFlagAdapter } from "@repo/app/shared/feature-flags/feature-flag-adapter";
import { ARTIFACT_STATUS_ROOT_ORDER_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderView, wireRow } from "./test-helpers";

vi.mock("../use-desktop-github-connect", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../use-desktop-github-connect")>();
  return {
    ...actual,
    useDesktopGitHubConnect: () => ({
      connectState: actual.DesktopGitHubConnectState.Idle,
      connectGitHub: vi.fn(),
    }),
  };
});

const listMock = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {},
  });
  listMock.mockImplementation(() =>
    Promise.resolve({
      items: [wireRow],
      total: 1,
      viewerScope: BranchViewerScope.Self,
    })
  );
});

describe("BranchesView status-ordering readiness (ISS-9437)", () => {
  it("does not read while the ordering assignment is still unresolved", async () => {
    const view = renderView(
      dataSource(),
      undefined,
      [],
      "/branches",
      true,
      adapter({ resolved: false, enabled: false })
    );

    await waitFor(() => expect(view.queryClient).toBeDefined());
    expect(listMock).not.toHaveBeenCalled();
    view.unmount();
  });

  it("reads once the ordering assignment has settled", async () => {
    const view = renderView(
      dataSource(),
      undefined,
      [],
      "/branches",
      true,
      adapter({ resolved: true, enabled: false })
    );

    await waitFor(() => expect(listMock).toHaveBeenCalled());
    view.unmount();
  });

  it("reads on a settled assignment that turns the key ON", async () => {
    const view = renderView(
      dataSource(),
      undefined,
      [],
      "/branches",
      true,
      adapter({ resolved: true, enabled: true })
    );

    await waitFor(() => expect(listMock).toHaveBeenCalled());
    view.unmount();
  });
});

function adapter(options: {
  resolved: boolean;
  enabled: boolean;
}): FeatureFlagAdapter {
  return {
    useFeatureFlagEnabled: (key: string) =>
      key === ARTIFACT_STATUS_ROOT_ORDER_FEATURE_FLAG_KEY
        ? options.enabled
        : false,
    useFeatureFlagResolved: (key: string) =>
      key === ARTIFACT_STATUS_ROOT_ORDER_FEATURE_FLAG_KEY
        ? options.resolved
        : true,
  };
}

function dataSource(): BranchesDataSource {
  return {
    scope: "local",
    list: listMock,
    detail: () => new Promise<never>(() => undefined),
    comments: () => new Promise<never>(() => undefined),
    trace: () => Promise.resolve(unavailableBranchTraceResult()),
    usage: () => new Promise<BranchUsageSummary>(() => undefined),
    analytics: () => Promise.resolve(makeBranchAnalytics()),
  } as unknown as BranchesDataSource;
}
