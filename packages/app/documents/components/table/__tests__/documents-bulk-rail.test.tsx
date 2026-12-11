import { ApiKeyScope } from "@repo/api/src/types/api-key";
import { BULK_PRIORITY_ACTION_ID } from "@repo/app/documents/components/table/bulk-priority-picker";
import { BULK_STATUS_ACTION_ID } from "@repo/app/documents/components/table/bulk-status-picker";
import {
  type DocumentsBulkActionDescriptor,
  DocumentsBulkActionId,
} from "@repo/app/documents/components/table/documents-bulk-action-ids";
import { MOVE_TO_PROJECT_BULK_ACTION_LABEL } from "@repo/app/shared/bulk-actions/move-to-project-presentation";
import { makeArtifact } from "@repo/app/shared/test-fixtures/documents";
import {
  BULK_REMOVE_TAG_ACTION_ID,
  BULK_TAG_ACTION_ID,
} from "@repo/app/tags/lib/bulk-tag-labels";
import { TableBulkActionUndo } from "@repo/design-system/components/ui/table-bulk-actions";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const railGate = vi.hoisted(() => ({ enabled: false }));

vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabledOptional: () => railGate.enabled,
}));

const MUTATION_STUBS = vi.hoisted(() => [
  { id: "bulk-status", label: "Change Status" },
  { id: "bulk-priority", label: "Change Priority" },
  { id: "bulk-tag", label: "Add Tag" },
  { id: "bulk-remove-tag", label: "Remove Tag" },
]);

vi.mock("@repo/app/documents/components/table/documents-bulk-actions", () => ({
  DocumentsBulkActions: () => <div data-testid="closed-gate-bulk-actions" />,
  useDocumentsBulkActionDescriptors: () =>
    MUTATION_STUBS.map((stub) => ({
      icon: null,
      id: stub.id,
      kind: "command" as const,
      label: stub.label,
      onSelect: () => undefined,
      undo: "not_implemented" as const,
    })),
}));
vi.mock("@repo/app/documents/hooks/use-artifact-favorites", () => ({
  useFavoriteArtifacts: () => ({ data: [] }),
}));

import {
  DOCUMENTS_RAIL_ACTION_PERMISSIONS,
  DOCUMENTS_RAIL_DELETE_ACTION_ID,
  DOCUMENTS_RAIL_MERGE_ACTION_ID,
  DOCUMENTS_RAIL_MOVE_ACTION_ID,
  DOCUMENTS_RAIL_SESSION_AUTH_ONLY,
  DocumentsRailActionId,
  documentsRailActions,
} from "@repo/app/documents/components/table/documents-bulk-rail";
import { DocumentsSelectionBar } from "@repo/app/documents/components/table/documents-selection-bar";

const SELECTED_IDS = ["artifact-1", "artifact-2"];

function selectionBar(
  selectedIds: readonly string[],
  handlers: Handlers,
  manualPlacementEnabled = false
) {
  return (
    <DocumentsSelectionBar
      canBulkDelete={true}
      canBulkMove={true}
      canMerge={true}
      canUseDocumentActions={true}
      manualPlacementEnabled={manualPlacementEnabled}
      onBulkDelete={handlers.onBulkDelete}
      onBulkMove={handlers.onBulkMove}
      onClear={vi.fn()}
      onMerge={handlers.onMerge}
      onRetain={vi.fn()}
      selectedIds={[...selectedIds]}
      selectedRows={selectedIds.map((id) => makeArtifact({ id }))}
    />
  );
}

function renderSelectionBar(
  selectedIds: readonly string[] = SELECTED_IDS,
  manualPlacementEnabled = false
) {
  const handlers = {
    onBulkDelete: vi.fn(),
    onBulkMove: vi.fn(),
    onMerge: vi.fn(),
  };
  const { rerender } = render(
    selectionBar(selectedIds, handlers, manualPlacementEnabled),
    { wrapper: testQueryWrapper }
  );
  return {
    ...handlers,
    select: (next: readonly string[]) =>
      rerender(selectionBar(next, handlers, manualPlacementEnabled)),
  };
}

describe("legacy selection bar layout", () => {
  it("wraps the rail-off bar's count and actions, keeping its gap-x-4 spacing", () => {
    const { container } = render(
      selectionBar(SELECTED_IDS, {
        onBulkDelete: vi.fn(),
        onBulkMove: vi.fn(),
        onMerge: vi.fn(),
      })
    );
    const surface = container.querySelector(".pointer-events-auto");
    expect(surface?.parentElement).toHaveClass("min-w-0");
    expect(surface).toHaveClass(
      "max-w-full",
      "flex-wrap",
      "justify-center",
      "gap-x-4",
      "gap-y-2"
    );
    expect(
      screen.getByRole("button", { name: "Clear Selected" }).parentElement
    ).toHaveClass("min-w-0", "flex-wrap", "justify-center");
  });

  it.each([false, true])(
    "gives the rail-off bar's shared sticky wrapper the px-3 gutter, manual placement=%s (ISS-14361)",
    (manualPlacementEnabled) => {
      const { container } = render(
        selectionBar(
          SELECTED_IDS,
          { onBulkDelete: vi.fn(), onBulkMove: vi.fn(), onMerge: vi.fn() },
          manualPlacementEnabled
        )
      );
      const surface = container.querySelector(".pointer-events-auto");
      expect(surface?.parentElement).toHaveClass("sticky", "px-3");
    }
  );
});

type Handlers = {
  onBulkDelete: () => void;
  onBulkMove: () => void;
  onMerge: () => void;
};

beforeEach(() => {
  railGate.enabled = false;
});

describe("ISS-9329 — the project surface hosts the artifact bulk bar", () => {
  it("mounts the shared artifact bar when the gate is open", () => {
    railGate.enabled = true;
    renderSelectionBar();

    expect(
      screen.getByRole("toolbar", { name: "2 artifacts selected" })
    ).toBeTruthy();
  });

  it("renders the existing selection bar and no artifact rail while the gate is closed", () => {
    renderSelectionBar(SELECTED_IDS, true);

    expect(screen.queryByRole("toolbar")).toBeNull();
    expect(screen.getByRole("button", { name: "Clear Selected" })).toBeTruthy();
    expect(screen.getByTestId("closed-gate-bulk-actions")).toBeTruthy();
    expect(screen.getByText("2 items selected").parentElement).toHaveClass(
      "max-w-full",
      "flex-wrap"
    );
    expect(
      screen.getByRole("button", { name: "Clear Selected" }).parentElement
    ).toHaveClass("min-w-0", "flex-wrap");
  });

  it("carries merge, move and delete onto the rail, so opening the gate removes nothing", () => {
    railGate.enabled = true;
    renderSelectionBar();
    const toolbar = screen.getByRole("toolbar");

    for (const label of [
      "Change Status",
      "Change Priority",
      "Add Tag",
      "Favorite",
      "Assign owner",
      "Merge",
      "Move to Project",
      "Delete",
    ]) {
      const control = screen.getByRole("button", { name: label });
      expect(toolbar.contains(control)).toBe(true);
    }
  });

  it.each([false, true])(
    "draws the shared Layers2 move icon and label, rail=%s (ISS-13571)",
    (rail) => {
      railGate.enabled = rail;
      renderSelectionBar();

      const move = screen.getByRole("button", {
        name: MOVE_TO_PROJECT_BULK_ACTION_LABEL,
      });
      expect(move.querySelector("svg.lucide-layers-2")).not.toBeNull();
    }
  );

  it("states the selected count where a screen reader can hear it", () => {
    railGate.enabled = true;
    renderSelectionBar();

    expect(screen.getByRole("status")).toHaveTextContent(
      "2 artifacts selected"
    );
  });

  it("announces the first selection, because the region is mounted before it", () => {
    railGate.enabled = true;
    const { select } = renderSelectionBar([]);

    const region = screen.getByRole("status");
    expect(region).toHaveTextContent("No artifacts selected");
    expect(screen.queryByRole("toolbar")).toBeNull();

    select(["artifact-1"]);

    expect(screen.getByRole("status")).toBe(region);
    expect(region).toHaveTextContent("1 artifact selected");
    expect(screen.getByRole("toolbar")).toBeTruthy();
  });

  it("announces the cleared state, because the region outlives the rail", () => {
    railGate.enabled = true;
    const { select } = renderSelectionBar();
    const region = screen.getByRole("status");

    select([]);

    expect(screen.queryByRole("toolbar")).toBeNull();
    expect(screen.getByRole("status")).toBe(region);
    expect(region).toHaveTextContent("No artifacts selected");
  });

  it("routes the rail's Delete through the surface's confirmation request, never a mutation", async () => {
    railGate.enabled = true;
    const { onBulkDelete, onBulkMove, onMerge } = renderSelectionBar();

    const rail = within(screen.getByRole("toolbar"));
    await userEvent.click(rail.getByRole("button", { name: "Delete" }));

    expect(onBulkDelete).toHaveBeenCalledTimes(1);
    expect(onBulkMove).not.toHaveBeenCalled();
    expect(onMerge).not.toHaveBeenCalled();
  });
});

describe("ISS-9329 AC4 — every control on the rail states its permission", () => {
  const mutationStubs: readonly DocumentsBulkActionDescriptor[] = Object.values(
    DocumentsBulkActionId
  ).map((id) => ({
    icon: null,
    id,
    kind: "command",
    label: id,
    onSelect: () => undefined,
    undo: TableBulkActionUndo.NotImplemented,
  }));

  it("mocks the mutation descriptors under the pickers' real ids", () => {
    expect(MUTATION_STUBS.map((stub) => stub.id)).toEqual([
      BULK_STATUS_ACTION_ID,
      BULK_PRIORITY_ACTION_ID,
      BULK_TAG_ACTION_ID,
      BULK_REMOVE_TAG_ACTION_ID,
    ]);
  });

  it("produces only ids the permission table declares", () => {
    const actions = documentsRailActions({
      canBulkDelete: true,
      canBulkMove: true,
      canMerge: true,
      mutations: mutationStubs,
      onBulkDelete: () => undefined,
      onBulkMove: () => undefined,
      onMerge: () => undefined,
    });

    expect(actions).toHaveLength(7);
    const declared = new Set<string>(Object.values(DocumentsRailActionId));
    expect(declared.size).toBe(9);
    for (const action of actions) {
      expect(declared.has(action.id)).toBe(true);
    }
  });

  it("assigns delete the delete scope and the rest write per DOC-36 R16, and states merge has no API-key path", () => {
    expect(
      DOCUMENTS_RAIL_ACTION_PERMISSIONS[DOCUMENTS_RAIL_DELETE_ACTION_ID]
    ).toBe(ApiKeyScope.Delete);
    expect(
      DOCUMENTS_RAIL_ACTION_PERMISSIONS[DOCUMENTS_RAIL_MOVE_ACTION_ID]
    ).toBe(ApiKeyScope.Write);
    expect(DOCUMENTS_RAIL_ACTION_PERMISSIONS[BULK_STATUS_ACTION_ID]).toBe(
      ApiKeyScope.Write
    );
    expect(
      DOCUMENTS_RAIL_ACTION_PERMISSIONS[DOCUMENTS_RAIL_MERGE_ACTION_ID]
    ).toBe(DOCUMENTS_RAIL_SESSION_AUTH_ONLY);
  });

  it("declares delete un-undoable, because it is confirmed beforehand instead", () => {
    const [deleteAction] = documentsRailActions({
      canBulkDelete: true,
      canBulkMove: false,
      canMerge: false,
      mutations: [],
      onBulkDelete: () => undefined,
      onBulkMove: () => undefined,
      onMerge: () => undefined,
    });

    expect(deleteAction.id).toBe(DOCUMENTS_RAIL_DELETE_ACTION_ID);
    expect(deleteAction.undo).toBe(TableBulkActionUndo.Unsupported);
  });

  it.each([
    [undefined, TableBulkActionUndo.Supported],
    [TableBulkActionUndo.NotImplemented, TableBulkActionUndo.NotImplemented],
  ])(
    "claims Move Undo only where the host builds one (moveUndo=%s)",
    (moveUndo, expected) => {
      const [moveAction] = documentsRailActions({
        canBulkDelete: false,
        canBulkMove: true,
        canMerge: false,
        moveUndo,
        mutations: [],
        onBulkDelete: () => undefined,
        onBulkMove: () => undefined,
        onMerge: () => undefined,
      });

      expect(moveAction.id).toBe(DOCUMENTS_RAIL_MOVE_ACTION_ID);
      expect(moveAction.undo).toBe(expected);
    }
  );
});

function testQueryWrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      {children}
    </QueryClientProvider>
  );
}
