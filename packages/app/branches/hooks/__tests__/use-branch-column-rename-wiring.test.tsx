import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthAdapterProvider } from "../../../shared/auth/provider";
import { createStaticAuthAdapter } from "../../../shared/auth/static-auth-adapter";
import { parseBranchSavedViews } from "../../lib/branch-saved-views";
import {
  BranchSortDir,
  BranchSortKey,
  DEFAULT_BRANCH_SORT_KEY,
} from "../../lib/branch-sort-group";
import { useBranchViewState } from "../use-branch-view-state";

const { LEGACY_RENAME_PREFIX } = vi.hoisted(() => ({
  LEGACY_RENAME_PREFIX: "legacy:",
}));

vi.mock("../../lib/branch-column-renames", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../lib/branch-column-renames")>();
  const normalizeBranchColumnId = (columnId: string): string =>
    columnId.startsWith(LEGACY_RENAME_PREFIX)
      ? columnId.slice(LEGACY_RENAME_PREFIX.length)
      : actual.normalizeBranchColumnId(columnId);
  return {
    ...actual,
    normalizeBranchColumnId,
    normalizeBranchColumnIds: (columnIds: readonly string[]): string[] =>
      columnIds.map(normalizeBranchColumnId),
    normalizeBranchColumnWidths: (
      columnWidths: Readonly<Record<string, number>>
    ): Record<string, number> =>
      Object.fromEntries(
        Object.entries(columnWidths).map(([columnId, width]) => [
          normalizeBranchColumnId(columnId),
          width,
        ])
      ),
    normalizeStoredBranchSortKey: (value: unknown): unknown =>
      typeof value === "string" ? normalizeBranchColumnId(value) : value,
  };
});

const LEGACY_REPO_ID = `${LEGACY_RENAME_PREFIX}${BranchSortKey.Repo}`;
const USER_ID = "user_branch_rename";
const STORAGE_KEY = `branches:saved-view:branches:web:approved:u:${USER_ID}`;

function signedIn({ children }: { children: ReactNode }) {
  return (
    <AuthAdapterProvider adapter={createStaticAuthAdapter({ userId: USER_ID })}>
      {children}
    </AuthAdapterProvider>
  );
}

afterEach(() => localStorage.clear());

describe("ISS-9447 M5: a renamed Branches column id in the live saved view", () => {
  it("resolves the stored sort key instead of falling back to the default", async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        hiddenColumns: [],
        sortDir: BranchSortDir.Asc,
        sortKey: LEGACY_REPO_ID,
      })
    );

    const { result } = renderHook(
      () => useBranchViewState("branches:web", true),
      { wrapper: signedIn }
    );

    await waitFor(() => expect(result.current.isViewReady).toBe(true));
    expect(result.current.sortKey).toBe(BranchSortKey.Repo);
    expect(result.current.sortKey).not.toBe(DEFAULT_BRANCH_SORT_KEY);
    expect(result.current.sortDir).toBe(BranchSortDir.Asc);
  });

  it("resolves a renamed id on the hidden-column and column-order axes", async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        columnOrder: [LEGACY_REPO_ID, "status"],
        hiddenColumns: [LEGACY_REPO_ID],
        sortDir: BranchSortDir.Desc,
        sortKey: BranchSortKey.Name,
      })
    );

    const { result } = renderHook(
      () => useBranchViewState("branches:web", true),
      { wrapper: signedIn }
    );

    await waitFor(() => expect(result.current.isViewReady).toBe(true));
    expect(result.current.visibleColumns.has("repo")).toBe(false);
    expect(result.current.columnOrder).toEqual(["repo", "status"]);
  });

  it("resolves a renamed id on the column-WIDTH axis too", async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        columnWidths: { [LEGACY_REPO_ID]: 210 },
        hiddenColumns: [],
        sortDir: BranchSortDir.Desc,
        sortKey: BranchSortKey.Name,
      })
    );

    const { result } = renderHook(
      () => useBranchViewState("branches:web", true),
      { wrapper: signedIn }
    );

    await waitFor(() => expect(result.current.isViewReady).toBe(true));
    expect(result.current.columnWidths).toEqual({ [BranchSortKey.Repo]: 210 });
  });
});

describe("ISS-9447 M5: a renamed Branches column id in a NAMED saved view", () => {
  it("resolves it on all four id-keyed axes rather than dropping or ignoring it", () => {
    const [view] = parseBranchSavedViews({
      activeViewId: "v1",
      views: [
        {
          arrangement: {
            columnOrder: [LEGACY_REPO_ID, "status"],
            columnWidths: { [LEGACY_REPO_ID]: 210 },
            hiddenColumns: [LEGACY_REPO_ID],
            sortDir: BranchSortDir.Asc,
            sortKey: LEGACY_REPO_ID,
          },
          id: "v1",
          name: "Mine",
        },
      ],
    }).views;

    expect(view.arrangement.sortKey).toBe(BranchSortKey.Repo);
    expect(view.arrangement.hiddenColumns).toEqual([BranchSortKey.Repo]);
    expect(view.arrangement.columnOrder).toEqual([
      BranchSortKey.Repo,
      "status",
    ]);
    expect(view.arrangement.columnWidths).toEqual({
      [BranchSortKey.Repo]: 210,
    });
  });
});
