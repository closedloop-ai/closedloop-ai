import { ArtifactType } from "@repo/api/src/types/artifact";
import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, expect, it } from "vitest";
import {
  firstId,
  mountProjectArtifactList,
  projectArtifactListMocks,
  resetProjectArtifactListMocks,
  tree,
} from "./support/project-artifact-list-live-harness";

const OPEN_DETAIL = "Open detail";
const mocks = projectArtifactListMocks();

beforeEach(resetProjectArtifactListMocks);

it("offers Open detail only on rows whose detail route resolves", () => {
  mocks.realView = true;
  const branch = {
    ...tree.nodes[1]!.root,
    type: ArtifactType.Branch,
    subtype: null,
    slug: null,
  };
  mountProjectArtifactList("group=none", {
    ...tree,
    nodes: [tree.nodes[0]!, { root: branch, children: [] }],
  });

  fireEvent.contextMenu(gridRow(firstId));
  expect(screen.getByRole("menuitem", { name: OPEN_DETAIL })).toBeVisible();
  fireEvent.keyDown(document.activeElement ?? document.body, {
    key: "Escape",
  });

  fireEvent.contextMenu(gridRow(branch.id));
  expect(screen.queryByRole("menuitem", { name: OPEN_DETAIL })).toBeNull();
});

function gridRow(id: string): HTMLElement {
  const row = document.querySelector<HTMLElement>(`[data-grid-row-id="${id}"]`);
  if (!row) {
    throw new Error(`Expected grid row ${id}`);
  }
  return row;
}
