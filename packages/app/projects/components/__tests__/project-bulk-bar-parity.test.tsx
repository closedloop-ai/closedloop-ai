import { ArtifactSubtype, ArtifactType } from "@repo/api/src/types/artifact";
import { DocumentsBulkRail } from "@repo/app/documents/components/table/documents-bulk-rail";
import { projectArtifactListRow } from "@repo/app/projects/lib/project-artifact-list-adapter";
import { makeArtifact } from "@repo/app/shared/test-fixtures/documents";
import { makeProject } from "@repo/app/shared/test-fixtures/project";
import { TableBulkActionUndo } from "@repo/design-system/components/ui/table-bulk-actions";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { ProjectRegisteredSelectionActions } from "../project-registered-selection-actions";
import {
  artifact,
  firstId,
  secondId,
} from "./support/project-artifact-list-live-harness";

vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabledOptional: () => true,
}));
vi.mock("@repo/app/shared/api/use-api-client-optional", () => ({
  useApiClientOptional: () => ({ post: vi.fn() }),
}));
vi.mock("@repo/app/documents/hooks/use-documents", () => ({
  useBatchDeleteDocuments: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useBatchUpdatePriority: () => ({ isPending: false, mutate: vi.fn() }),
  useBatchUpdateStatus: () => ({
    isPending: false,
    mutate: vi.fn(),
    mutateAsync: vi.fn(),
  }),
  useMergeDocuments: () => ({ isPending: false, mutateAsync: vi.fn() }),
}));
vi.mock("@repo/app/documents/hooks/use-artifact-favorites", () => ({
  useFavoriteArtifacts: () => ({ data: [] }),
}));
vi.mock("@repo/app/tags/components/bulk-tag-action", () => ({
  useBulkTagFamilyActions: () =>
    ["bulk-tag", "bulk-remove-tag"].map((id) => ({
      icon: <svg aria-hidden />,
      id,
      kind: "command",
      label: id === "bulk-tag" ? "Add Tag" : "Remove Tag",
      onSelect: vi.fn(),
      undo: TableBulkActionUndo.NotImplemented,
    })),
}));

const PROJECT = makeProject({ id: "project-1" });
const SHARED_ORDER = [
  "Favorite",
  "Change Status",
  "Change Priority",
  "Add Tag",
  "Remove Tag",
  "Assign owner",
  "Move to Project",
  "Delete",
  "Clear selection",
];

function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      {children}
    </QueryClientProvider>
  );
}

function barButtons(): HTMLElement[] {
  return within(screen.getByRole("toolbar")).getAllByRole("button");
}

function nameOf(button: HTMLElement): string {
  return button.getAttribute("aria-label") ?? button.textContent ?? "";
}

function renderProjectBar() {
  const documents = [artifact(firstId, "First"), artifact(secondId, "Second")];
  const detailed = documents.map((document) => ({
    ...document,
    subtype: ArtifactSubtype.Feature,
    type: ArtifactType.Document,
  }));
  render(
    <ProjectRegisteredSelectionActions
      artifactsById={new Map(detailed.map((row) => [row.id, row]))}
      favoriteIds={new Set()}
      favoritesLoaded
      onClear={vi.fn()}
      onRetain={vi.fn()}
      project={PROJECT}
      selectedRows={detailed.map((row) =>
        projectArtifactListRow(row, null, PROJECT.name, Date.now())
      )}
      users={[]}
    />,
    { wrapper }
  );
  return barButtons();
}

function renderDocumentsBar() {
  const rows = [makeArtifact({ id: firstId }), makeArtifact({ id: secondId })];
  render(
    <DocumentsBulkRail
      canBulkDelete
      canBulkMove
      canMerge={false}
      onBulkDelete={vi.fn()}
      onBulkMove={vi.fn()}
      onClear={vi.fn()}
      onMerge={vi.fn()}
      onRetain={vi.fn()}
      selectedIds={rows.map((row) => row.id)}
      selectedRows={rows}
    />,
    { wrapper }
  );
  return barButtons();
}

async function tooltipByName(buttons: HTMLElement[]) {
  const shown: [string, string | null][] = [];
  for (const button of buttons) {
    fireEvent.keyDown(button, { key: "Tab" });
    fireEvent.focus(button);
    shown.push([
      nameOf(button),
      (await screen.findByRole("tooltip")).textContent,
    ]);
    fireEvent.blur(button);
  }
  return shown;
}

describe("Project Detail and Documents draw one bulk bar (ISS-13043 E, R-IDENTICAL-LISTS)", () => {
  it("draws only icon controls with accessible names on Project Detail, as Documents does", () => {
    for (const buttons of [renderDocumentsBar()]) {
      for (const button of buttons) {
        expect(button.textContent?.trim()).toBe("");
      }
    }
    document.body.innerHTML = "";
    for (const button of renderProjectBar()) {
      expect(nameOf(button)).not.toBe("");
      expect(button.textContent?.trim()).toBe("");
    }
  });

  it("orders the shared actions the same on both bars and keeps Project Detail's own", () => {
    const documents = renderDocumentsBar().map(nameOf);
    document.body.innerHTML = "";
    const project = renderProjectBar().map(nameOf);

    const shared = (names: string[]) =>
      names.filter((name) => SHARED_ORDER.includes(name));
    expect(shared(project)).toEqual(shared(documents));
    expect(project).toContain("Remove Tag");
    expect(documents).toContain("Remove Tag");
  });

  it("shows each action's existing name as its tooltip on both bars", async () => {
    for (const buttons of [renderDocumentsBar, renderProjectBar]) {
      const shown = await tooltipByName(buttons());
      expect(shown.filter(([name, tip]) => !tip?.includes(name))).toEqual([]);
      document.body.innerHTML = "";
    }
  });
});
