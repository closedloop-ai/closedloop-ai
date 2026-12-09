import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import {
  currentProjectArtifactListView as currentView,
  mountProjectArtifactList as mount,
  projectArtifactListMocks,
  resetProjectArtifactListMocks,
} from "./support/project-artifact-list-live-harness";

const mocks = projectArtifactListMocks();

beforeEach(resetProjectArtifactListMocks);

const HEADER_MENU_ITEMS = [
  "Sort ascending",
  "Sort descending",
  "Filter",
  "Group",
  "Move column",
];
const FILTER_SEARCH_PLACEHOLDER = "Filter...";

describe("ProjectArtifactList column header menu", () => {
  it("offers Sort, Filter, Group and Move in the tree header menu, and opens the same Filter content", async () => {
    mocks.realView = true;
    mount("");

    await screen.findByTestId("project-hierarchy-host");
    const menu = await openHeaderMenu("Owner");

    expect(menuItemNames(menu)).toEqual(HEADER_MENU_ITEMS);
    fireEvent.keyDown(within(menu).getByRole("menuitem", { name: "Filter" }), {
      key: "ArrowRight",
    });
    expect(
      await screen.findByPlaceholderText(FILTER_SEARCH_PLACEHOLDER)
    ).toBeInTheDocument();
  });

  it("lands in the grouped flat list when Group is picked from a tree header", async () => {
    mocks.realView = true;
    mount("");
    await screen.findByTestId("project-hierarchy-host");

    const menu = await openHeaderMenu("Owner");
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Group" }));

    await waitFor(() =>
      expect(
        document.querySelectorAll("[data-grid-group-header]").length
      ).toBeGreaterThan(0)
    );
    expect(screen.queryByTestId("project-hierarchy-host")).toBeNull();
    expect(currentView().controller.groupBy).toBe("owner");
  });

  it("[ISS-13167] reads comment counts without the people detail while Collaborators is not shown", async () => {
    mocks.realView = true;
    mount("");
    await screen.findByTestId("project-hierarchy-host");

    expect(mocks.metadataRead).toHaveBeenCalledWith(
      expect.objectContaining({
        includePeople: true,
        includePeopleDetail: false,
      })
    );
  });

  it("[ISS-14616] reads the people detail once Collaborators is shown", async () => {
    mocks.realView = true;
    mount("columns=owner,collaborators");
    await screen.findByTestId("project-hierarchy-host");

    await waitFor(() =>
      expect(mocks.metadataRead).toHaveBeenLastCalledWith(
        expect.objectContaining({ includePeopleDetail: true })
      )
    );
  });
});

async function openHeaderMenu(column: string): Promise<HTMLElement> {
  fireEvent.pointerDown(
    await screen.findByRole("button", { name: `${column} column options` }),
    { button: 0, ctrlKey: false }
  );
  return await screen.findByRole("menu");
}

function menuItemNames(menu: HTMLElement): (string | null)[] {
  return within(menu)
    .getAllByRole("menuitem")
    .map((item) => item.textContent);
}
