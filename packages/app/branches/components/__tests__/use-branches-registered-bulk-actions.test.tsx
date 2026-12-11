import { ArtifactBulkAction } from "@repo/api/src/types/artifact-bulk-action";
import {
  BatchItemFailureCode,
  batchItemApplied,
  batchItemFailed,
} from "@repo/api/src/types/batch-mutation-result";
import { BatchMutationRoute } from "@repo/api/src/types/batch-mutation-routes";
import { toast } from "@repo/design-system/components/ui/sonner";
import type {
  TableBulkActionDescriptor,
  TableBulkSelectionControls,
} from "@repo/design-system/components/ui/table-bulk-actions";
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BULK_FAVORITE_ACTION_ID } from "../../../agents/components/sessions/sessions-bulk-favorite-action";
import type { MoveEntityDialog } from "../../../documents/components/move-entity-dialog";
import { artifactFavoriteKeys } from "../../../documents/hooks/artifact-favorite-keys";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import type { BranchRow } from "../../lib/branch-row";
import { useBranchesRegisteredBulkActions } from "../use-branches-registered-bulk-actions";
import { BRANCH_ROW_A, BRANCH_ROW_B } from "./branches-list-rows.fixtures";

vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

const { moveDialog } = vi.hoisted(() => ({
  moveDialog: vi.fn<(props: ComponentProps<typeof MoveEntityDialog>) => null>(
    () => null
  ),
}));
vi.mock("../../../documents/components/move-entity-dialog", () => ({
  MoveEntityDialog: moveDialog,
}));

const ARTIFACT_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ARTIFACT_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ROW_A: BranchRow = { ...BRANCH_ROW_A, artifactId: ARTIFACT_A };
const ROW_B: BranchRow = { ...BRANCH_ROW_B, artifactId: ARTIFACT_B };
const LOCAL_ROW: BranchRow = {
  ...BRANCH_ROW_A,
  id: "owner%2Fweb::local-only",
  branchName: "local-only",
};
const ROWS = [ROW_A, ROW_B, LOCAL_ROW];

type FavoriteWrite = { artifactIds: string[]; favorite: boolean };

describe("useBranchesRegisteredBulkActions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("favorites only the selected rows with an artifact id, by artifact id, and undoes them", async () => {
    const writes: FavoriteWrite[] = [];
    const favorite = favoriteAction(
      renderActions({ favoriteIds: [], writes }),
      ROWS
    );
    const selection = selectionControls();

    expect(favorite.label).toBe("Favorite");
    expect(favorite.kind === "command" && favorite.pressed).toBe(false);
    act(() => select(favorite, selection));

    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    expect(writes).toEqual([
      { artifactIds: [ARTIFACT_A, ARTIFACT_B], favorite: true },
    ]);
    expect(toast.success).toHaveBeenCalledWith(
      "Added to favorites for 2 items",
      { action: { label: "Undo", onClick: expect.any(Function) } }
    );
    expect(selection.retain).toHaveBeenCalledExactlyOnceWith([LOCAL_ROW.id]);
    expect(selection.clear).not.toHaveBeenCalled();

    act(() => undoFrom(vi.mocked(toast.success).mock.calls[0]?.[1]));
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]).toEqual({
      artifactIds: [ARTIFACT_A, ARTIFACT_B],
      favorite: false,
    });
  });

  it("clears a selection where every row has an artifact id", async () => {
    const favorite = favoriteAction(
      renderActions({ favoriteIds: [], writes: [] }),
      [ROW_A, ROW_B]
    );
    const selection = selectionControls();

    act(() => select(favorite, selection));

    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    expect(selection.clear).toHaveBeenCalledTimes(1);
    expect(selection.retain).not.toHaveBeenCalled();
  });

  it("reports an Undo the server refuses", async () => {
    const writes: FavoriteWrite[] = [];
    const server = { status: 200 };
    const favorite = favoriteAction(
      renderActions({ favoriteIds: [], server, writes }),
      ROWS
    );

    act(() => select(favorite, selectionControls()));
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));

    server.status = 500;
    act(() => undoFrom(vi.mocked(toast.success).mock.calls[0]?.[1]));

    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(writes).toHaveLength(2);
    expect(toast.error).toHaveBeenCalledWith("Couldn't undo favorite changes");
  });

  it("offers the remove form when every artifact row is already a favorite", async () => {
    const writes: FavoriteWrite[] = [];
    const favorite = favoriteAction(
      renderActions({ favoriteIds: [ARTIFACT_A, ARTIFACT_B], writes }),
      ROWS
    );

    expect(favorite.label).toBe("Remove from favorites");
    expect(favorite.kind === "command" && favorite.pressed).toBe(true);
    act(() => select(favorite, selectionControls()));

    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    expect(writes).toEqual([
      { artifactIds: [ARTIFACT_A, ARTIFACT_B], favorite: false },
    ]);
    expect(toast.success).toHaveBeenCalledWith(
      "Removed from favorites for 2 items",
      expect.anything()
    );
  });

  it("reports a partial run and keeps the failed and skipped rows selected", async () => {
    const writes: FavoriteWrite[] = [];
    const favorite = favoriteAction(
      renderActions({ favoriteIds: [], failIds: [ARTIFACT_B], writes }),
      ROWS
    );
    const selection = selectionControls();

    act(() => select(favorite, selection));

    await waitFor(() => expect(toast.warning).toHaveBeenCalledTimes(1));
    expect(toast.warning).toHaveBeenCalledWith(
      "Added to favorites for 1 of 2 items. 1 failed.",
      { action: { label: "Undo", onClick: expect.any(Function) } }
    );
    expect(selection.retain).toHaveBeenCalledExactlyOnceWith([
      ROW_B.id,
      LOCAL_ROW.id,
    ]);
    expect(selection.clear).not.toHaveBeenCalled();
  });

  it("offers no Favorite while read-only or when no selected row has an artifact id", () => {
    const writable = renderActions({ favoriteIds: [], writes: [] });
    const readOnly = renderActions({
      favoriteIds: [],
      readOnly: true,
      writes: [],
    });

    expect(actionIds(writable, [LOCAL_ROW])).not.toContain(
      BULK_FAVORITE_ACTION_ID
    );
    expect(actionIds(readOnly, ROWS)).not.toContain(BULK_FAVORITE_ACTION_ID);
    expect(actionIds(writable, ROWS)[0]).toBe(BULK_FAVORITE_ACTION_ID);
  });

  it("ISS-12670 registers Move to Project for writable Branch artifacts", () => {
    const writable = renderActions({ favoriteIds: [], writes: [] });
    const readOnly = renderActions({
      favoriteIds: [],
      readOnly: true,
      writes: [],
    });

    expect(actionIds(writable, [ROW_A, ROW_B])).toContain(
      ArtifactBulkAction.ChangeProject
    );
    expect(actionIds(writable, [LOCAL_ROW])).not.toContain(
      ArtifactBulkAction.ChangeProject
    );
    expect(actionIds(readOnly, [ROW_A, ROW_B])).not.toContain(
      ArtifactBulkAction.ChangeProject
    );
    expect(actionIds(writable, [ROW_A, ROW_B])).not.toContain(
      ArtifactBulkAction.ChangeOwner
    );
  });

  it("ISS-12670 passes the selected Branch artifact IDs into the shared move dialog", () => {
    const selection = selectionControls();
    render(
      <AppCoreStoryProviders>
        <BranchMoveHarness selection={selection} />
      </AppCoreStoryProviders>
    );
    fireEvent.click(screen.getByRole("button", { name: "Move to Project" }));
    const request = moveDialog.mock.lastCall?.[0];
    expect(request?.entities).toEqual([
      { id: ARTIFACT_A, projectId: ROW_A.projectId },
      { id: ARTIFACT_B, projectId: ROW_B.projectId },
    ]);
    expect(selection.clear).not.toHaveBeenCalled();
    act(() => request?.onSuccess?.());
    expect(selection.clear).toHaveBeenCalledOnce();
  });

  it("reads the favorite list only once the page holds rows", async () => {
    const emptyPageReads = countFavoriteReads([]);
    const loadedPageReads = countFavoriteReads(ROWS);

    await waitFor(() => expect(loadedPageReads()).toBe(1));
    expect(emptyPageReads()).toBe(0);
  });
});

function BranchMoveHarness({
  selection,
}: Readonly<{ selection: TableBulkSelectionControls }>) {
  const rows = [ROW_A, ROW_B];
  const { actions, confirmationDialog } =
    useBranchesRegisteredBulkActions(rows);
  const action = (typeof actions === "function" ? actions(rows) : actions).find(
    (candidate) => candidate.id === ArtifactBulkAction.ChangeProject
  );
  if (action?.kind !== "command") {
    throw new Error("Expected a registered Move to Project command");
  }
  return (
    <>
      <button
        onClick={() =>
          action.onSelect(
            rows.map((row) => row.id),
            selection
          )
        }
        type="button"
      >
        {action.label}
      </button>
      {confirmationDialog}
    </>
  );
}

function countFavoriteReads(rows: readonly BranchRow[]): () => number {
  let reads = 0;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <AppCoreStoryProviders
      apiRoutes={[
        {
          method: "GET",
          path: "/artifacts/favorites",
          respond: () => {
            reads += 1;
            return [];
          },
        },
      ]}
    >
      {children}
    </AppCoreStoryProviders>
  );
  renderHook(() => useBranchesRegisteredBulkActions(rows), { wrapper });
  return () => reads;
}

type BranchesBulkActions = ReturnType<
  typeof useBranchesRegisteredBulkActions
>["actions"];

function renderActions({
  failIds = [],
  favoriteIds,
  readOnly = false,
  server,
  writes,
}: {
  failIds?: readonly string[];
  favoriteIds: readonly string[];
  readOnly?: boolean;
  server?: { status: number };
  writes: FavoriteWrite[];
}): BranchesBulkActions {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <AppCoreStoryProviders
      apiRoutes={[
        {
          method: "POST",
          path: BatchMutationRoute.ArtifactsFavorites,
          get status() {
            return server?.status;
          },
          respond: ({ body }) => {
            const write = body as FavoriteWrite;
            writes.push(write);
            return {
              results: write.artifactIds.map((id) =>
                failIds.includes(id)
                  ? batchItemFailed(id, BatchItemFailureCode.ArtifactsNotFound)
                  : batchItemApplied(id)
              ),
            };
          },
        },
      ]}
      queryData={[
        [artifactFavoriteKeys.list(), favoriteIds.map((id) => ({ id }))],
      ]}
    >
      {children}
    </AppCoreStoryProviders>
  );
  return renderHook(() => useBranchesRegisteredBulkActions(ROWS, readOnly), {
    wrapper,
  }).result.current.actions;
}

function actionIds(
  actions: BranchesBulkActions,
  selectedRows: readonly BranchRow[]
): string[] {
  const resolved =
    typeof actions === "function" ? actions(selectedRows) : actions;
  return resolved.map((action) => action.id);
}

function favoriteAction(
  actions: BranchesBulkActions,
  selectedRows: readonly BranchRow[]
): TableBulkActionDescriptor {
  if (typeof actions !== "function") {
    throw new Error("Expected the registered Branches action builder");
  }
  const favorite = actions(selectedRows).find(
    (action) => action.id === BULK_FAVORITE_ACTION_ID
  );
  if (!favorite) {
    throw new Error("Expected the bulk Favorite action");
  }
  return favorite;
}

function select(
  action: TableBulkActionDescriptor,
  selection: TableBulkSelectionControls
): void {
  if (action.kind !== "command") {
    throw new Error("Expected a command action");
  }
  action.onSelect(
    ROWS.map((row) => row.id),
    selection
  );
}

function selectionControls() {
  return { clear: vi.fn(), retain: vi.fn() };
}

function undoFrom(options: unknown): void {
  const action =
    options && typeof options === "object" && "action" in options
      ? options.action
      : undefined;
  if (
    !(
      action &&
      typeof action === "object" &&
      "onClick" in action &&
      typeof action.onClick === "function"
    )
  ) {
    throw new Error("Expected an Undo toast action");
  }
  Reflect.apply(action.onClick, undefined, []);
}
