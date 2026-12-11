import { ArtifactType } from "@repo/api/src/types/artifact";
import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, expect, it } from "vitest";
import {
  mountProjectArtifactList,
  projectArtifactListMocks,
  resetProjectArtifactListMocks,
  tree,
} from "./support/project-artifact-list-live-harness";

const mocks = projectArtifactListMocks();

beforeEach(resetProjectArtifactListMocks);

it("AC-2 mirrors a real Deployment row and opens its preview URL", () => {
  mocks.realView = true;
  const deployment = {
    ...tree.nodes[1]!.root,
    type: ArtifactType.Deployment,
    subtype: null,
    slug: null,
    name: "Preview: feat/saved-project-filters",
    externalUrl:
      "https://preview.example.com/acme-web/feat/saved-project-filters",
  };
  mountProjectArtifactList("group=none", {
    ...tree,
    nodes: [tree.nodes[0]!, { root: deployment, children: [] }],
  });
  const row = document.querySelector<HTMLElement>(
    `[data-grid-row-id="${deployment.id}"]`
  );
  expect(row).not.toBeNull();
  if (!row) {
    throw new Error("Expected the seeded deployment row");
  }
  expect(row.querySelector("svg.lucide-rocket")).not.toBeNull();
  const link = row.querySelector<HTMLAnchorElement>("a[href]");
  expect(link).not.toBeNull();
  expect(link).toHaveTextContent(deployment.name);
  expect(link?.textContent?.trim()).toBe(deployment.name);
  expect(link).toHaveAttribute("href", deployment.externalUrl);
  expect(link).toHaveAttribute("target", "_blank");
  expect(link).toHaveAttribute("rel", "noopener noreferrer");
  fireEvent.contextMenu(row);
  expect(screen.getByRole("menuitem", { name: "Open detail" })).toBeVisible();
  expect(screen.getByRole("menuitem", { name: "Copy link" })).toBeVisible();
  expect(screen.queryByRole("menuitem", { name: "Delete" })).toBeNull();
});
