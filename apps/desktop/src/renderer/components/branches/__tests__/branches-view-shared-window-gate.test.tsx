import { BranchViewerScope } from "@repo/api/src/types/branch";
import { unavailableBranchTraceResult } from "@repo/api/src/types/branch-trace";
import { makeBranchAnalytics } from "@repo/app/branches/components/branch-analytics-fixtures";
import type {
  BranchesDataSource,
  BranchListOptions,
} from "@repo/app/branches/data-source/branches-data-source";
import {
  DEFAULT_DATE_RANGE,
  getStableDateWindowForRange,
} from "@repo/app/shared/lib/format-utils";
import { act, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { createPendingSharedWindow } from "../../../__tests__/pending-shared-window";
import { renderView, wireRow } from "./test-helpers";

const { sharedWindow } = vi.hoisted(() => ({
  sharedWindow: {} as ReturnType<typeof createPendingSharedWindow>,
}));

vi.mock("@repo/app/shared/hooks/use-shared-date-range", async () => {
  const { createPendingSharedWindow: create } = await import(
    "../../../__tests__/pending-shared-window"
  );
  Object.assign(sharedWindow, create());
  return { useSharedDateRange: () => sharedWindow.useSharedDateRange() };
});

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

const STORED_RANGE = "90d";

beforeEach(() => {
  sharedWindow.reset?.();
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {},
  });
});

describe("BranchesView waits for the remembered Desktop window", () => {
  it("sends no list read for the default window while the stored one resolves", async () => {
    const list = vi.fn((_filters: BranchListOptions) =>
      Promise.resolve({
        items: [wireRow],
        total: 1,
        viewerScope: BranchViewerScope.Self,
      })
    );
    const view = renderView(dataSource(list));
    await act(async () => undefined);

    expect(list).not.toHaveBeenCalled();

    act(() => sharedWindow.settle(STORED_RANGE));

    const stored = getStableDateWindowForRange(STORED_RANGE).startDate;
    const defaulted = getStableDateWindowForRange(DEFAULT_DATE_RANGE).startDate;
    const requested = () =>
      list.mock.calls.map(([filters]) => filters.startDate);
    await waitFor(() => expect(requested()).toContain(stored));
    expect(requested()).not.toContain(defaulted);
    view.unmount();
  });
});

function dataSource(list: BranchesDataSource["list"]): BranchesDataSource {
  return {
    scope: "local",
    list,
    detail: () => new Promise<never>(() => undefined),
    comments: () => new Promise<never>(() => undefined),
    trace: () => Promise.resolve(unavailableBranchTraceResult()),
    usage: () => new Promise<never>(() => undefined),
    analytics: () => Promise.resolve(makeBranchAnalytics()),
  };
}
