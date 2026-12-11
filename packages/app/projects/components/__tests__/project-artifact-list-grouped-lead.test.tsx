import type { ProjectTreeDetailsResponse } from "@repo/api/src/types/project-tree";
import { MANUAL_REORDER_HANDLE_NAME_PATTERN } from "@repo/app/shared/lib/manual-reorder-handle-label";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { stubResponsiveNarrowViewport } from "@repo/app/test/mocks/responsive-narrow-viewport";
import { waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import {
  artifact,
  childArtifact,
  currentProjectArtifactListView,
  firstId,
  mountProjectArtifactList as mount,
  projectArtifactListMocks,
  resetProjectArtifactListMocks,
  secondId,
} from "./support/project-artifact-list-live-harness";

const mocks = projectArtifactListMocks();
const childId = "77777777-7777-4777-8777-777777777777";
const DRAG_HANDLE_NAME = MANUAL_REORDER_HANDLE_NAME_PATTERN;
const EDIT_ARTIFACT_NAME = /Edit artifact name/;

const flatTree: ProjectTreeDetailsResponse = {
  nodes: [
    { root: artifact(firstId, "First issue"), children: [] },
    { root: artifact(secondId, "Second issue"), children: [] },
  ],
  externalParents: [],
  projectVersion: "version-from-rendered-tree",
  hierarchyRevision: "hierarchy-from-rendered-tree",
};

const nestedTree: ProjectTreeDetailsResponse = {
  ...flatTree,
  nodes: [
    {
      root: artifact(firstId, "First issue"),
      children: [childArtifact(childId, "Child issue", firstId, 1)],
    },
    { root: artifact(secondId, "Second issue"), children: [] },
  ],
};

beforeEach(() => {
  resetProjectArtifactListMocks();
  mocks.realView = true;
});

async function leadCellOf(rowId: string): Promise<HTMLElement> {
  await waitFor(() =>
    expect(
      document.querySelector(`[data-grid-row-id="${rowId}"]`)
    ).not.toBeNull()
  );
  const cell = document
    .querySelector(`[data-grid-row-id="${rowId}"]`)
    ?.querySelector<HTMLElement>("[data-grid-lead-cell]");
  if (!cell) {
    throw new Error("Expected the row's lead cell");
  }
  return cell;
}

describe("Project Detail grouped lead cell (ISS-13033, ISS-13043 AC-6)", () => {
  it.each(["none", "owner", "status"])(
    "lets editable project names reclaim the trailing selection space when grouped by %s (ISS-13116)",
    async (group) => {
      mount(`group=${group}`, nestedTree);
      for (const id of [firstId, secondId]) {
        const cell = await leadCellOf(id);
        const link = within(cell).getByRole("link");
        expect(link).toHaveClass("max-w-[calc(100%-3rem)]");
        expect(cell.querySelector("[data-row-selection-surface]")).toHaveClass(
          "min-w-4"
        );
        expect(
          within(cell).getByRole("button", { name: EDIT_ARTIFACT_NAME })
        ).toBeInTheDocument();
      }
    }
  );

  it("keeps a grouped All Artifacts phone lead free of drag and empty expander slots", async () => {
    const viewport = stubResponsiveNarrowViewport(true);
    const restoreWidth = stubContainerWidthPx(390);
    try {
      mount("group=status&columns=name", nestedTree, "all", undefined, []);
      const sibling = await leadCellOf(secondId);
      expect(
        within(sibling).queryByRole("button", { name: DRAG_HANDLE_NAME })
      ).toBeNull();
      expect(sibling.querySelector('[aria-hidden="true"].size-5')).toBeNull();
      const parent = await leadCellOf(firstId);
      expect(
        within(parent).getByRole("button", { name: "Expand First issue" })
      ).toBeInTheDocument();
    } finally {
      restoreWidth();
      viewport.restore();
    }
  });

  it.each(["owner", "status"])(
    "draws the kind icon, the ID and the title in that order when grouped by %s",
    async (group) => {
      mount(`group=${group}`, flatTree);
      const cell = await leadCellOf(secondId);

      const title = within(cell)
        .getAllByText("Second issue")
        .find((candidate) => candidate.parentElement?.querySelector("svg"));
      if (!title) {
        throw new Error("Expected the title beside the kind icon");
      }
      const lead = title.parentElement;
      const parts = Array.from(lead?.children ?? []);
      expect(parts.map((part) => part.tagName.toLowerCase())).toEqual([
        "svg",
        "span",
        "span",
      ]);
      expect(parts.at(-1)?.textContent).toBe("Second issue");
      expect(parts[1]?.textContent).toBe(
        currentProjectArtifactListView().controller.matchingArtifacts.find(
          (artifact) => artifact.id === secondId
        )?.slug
      );
    }
  );

  it.each(["owner", "status"])(
    "reserves no indent for nesting in a group with no parent row, grouped by %s",
    async (group) => {
      mount(`group=${group}`, flatTree);
      const cell = await leadCellOf(secondId);

      expect(cell.querySelector('[aria-hidden="true"].size-5')).toBeNull();
      expect(cell.querySelector('[class*="w-20"]')).toBeNull();
    }
  );

  it.each(["owner", "status"])(
    "keeps the expander column in a group that has a parent row, grouped by %s",
    async (group) => {
      mount(`group=${group}`, nestedTree);
      const sibling = await leadCellOf(secondId);

      expect(
        sibling.querySelector('[aria-hidden="true"].size-5')
      ).not.toBeNull();
    }
  );
});
