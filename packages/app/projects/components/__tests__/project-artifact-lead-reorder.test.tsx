import { IssueStatus } from "@repo/api/src/types/document";
import {
  ProjectArtifactPlacementPosition,
  ProjectArtifactPlacementSource,
} from "@repo/api/src/types/project-artifact-placement";
import type { ProjectTreeDetailsResponse } from "@repo/api/src/types/project-tree";
import { manualReorderHandleLabel } from "@repo/app/shared/lib/manual-reorder-handle-label";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  artifact,
  firstId,
  mountProjectArtifactList as mount,
  projectArtifactListMocks,
  resetProjectArtifactListMocks,
  secondId,
  tree,
} from "./support/project-artifact-list-live-harness";

const mocks = projectArtifactListMocks();
let originalInnerWidth: PropertyDescriptor | undefined;
let restoreContainerWidth: (() => void) | undefined;

beforeEach(() => {
  resetProjectArtifactListMocks();
  mocks.realView = true;
  originalInnerWidth = Object.getOwnPropertyDescriptor(
    globalThis.window,
    "innerWidth"
  );
});

afterEach(() => {
  restoreContainerWidth?.();
  restoreContainerWidth = undefined;
  if (originalInnerWidth) {
    Object.defineProperty(globalThis.window, "innerWidth", originalInnerWidth);
  } else {
    Reflect.deleteProperty(globalThis.window, "innerWidth");
  }
});

describe("ProjectArtifactLead row actions through the shared grid", () => {
  it.each([390, 767])("omits the reorder handle at %spx", (width) => {
    mountAtWidth(width);
    const lead = row(secondId).querySelector<HTMLElement>(
      "[data-grid-lead-cell]"
    );
    if (!lead) {
      throw new Error("Expected the narrow lead cell");
    }
    expect(
      within(lead).queryByRole("button", {
        name: manualReorderHandleLabel("Second"),
      })
    ).toBeNull();
    expect(
      within(row(secondId)).queryByRole("button", {
        name: manualReorderHandleLabel("Second"),
      })
    ).toBeNull();
  });

  it.each([768, 1024])(
    "keeps the reorder handle in the wide row utility rail at %spx",
    (width) => {
      mountAtWidth(width);
      const lead = row(secondId).querySelector<HTMLElement>(
        "[data-grid-lead-cell]"
      );
      if (!lead) {
        throw new Error("Expected the wide lead cell");
      }
      expect(
        within(lead).queryByRole("button", {
          name: manualReorderHandleLabel("Second"),
        })
      ).toBeNull();
      expect(
        within(row(secondId)).getByRole("button", {
          name: manualReorderHandleLabel("Second"),
        })
      ).toBeInTheDocument();
    }
  );
});

describe("ProjectArtifactReorderControl keyboard moves through the shared grid", () => {
  it.each([
    [firstId, "First", "ArrowDown"],
    [secondId, "Second", "ArrowUp"],
  ])("Ctrl+%s on %s moves the row", async (id, name, key) => {
    mount();
    fireEvent.keyDown(
      within(row(id)).getByRole("button", {
        name: manualReorderHandleLabel(name),
      }),
      { key, ctrlKey: true }
    );
    await waitFor(() => expect(mocks.placement).toHaveBeenCalledTimes(1));
  });

  it("Ctrl+ArrowRight nests a root row under its previous sibling", async () => {
    mount();
    fireEvent.keyDown(
      within(row(secondId)).getByRole("button", {
        name: manualReorderHandleLabel("Second"),
      }),
      { key: "ArrowRight", ctrlKey: true }
    );
    await waitFor(() => expect(mocks.placement).toHaveBeenCalledTimes(1));
    expect(mocks.placement.mock.calls[0]?.[0]).toMatchObject({
      sourceArtifactIds: [secondId],
    });
  });

  it("grouped: Ctrl+Shift+ArrowUp from the first group is a no-op, Ctrl+Shift+ArrowDown drops into the next group", async () => {
    mount("group=status");
    const handle = within(row(secondId)).getByRole("button", {
      name: manualReorderHandleLabel("Second"),
    });
    fireEvent.keyDown(handle, {
      key: "ArrowUp",
      ctrlKey: true,
      shiftKey: true,
    });
    fireEvent.keyDown(handle, {
      key: "ArrowDown",
      ctrlKey: true,
      shiftKey: true,
    });
    await waitFor(() => expect(mocks.placement).toHaveBeenCalledTimes(1));
    expect(mocks.placement.mock.calls[0]?.[0]).toMatchObject({
      sourceArtifactIds: [secondId],
      rootUpdates: { status: IssueStatus.InProgress },
      source: ProjectArtifactPlacementSource.Keyboard,
    });
  });
});

const UNRECOGNIZED_STORED_STATUS = "NOT_A_STATUS";
const ZERO_ID = "11111111-1111-4111-8111-111111111110";

describe("ProjectArtifactReorderControl keyboard move into a status group (ISS-13508)", () => {
  const unrecognizedFirstTree: ProjectTreeDetailsResponse = {
    ...tree,
    nodes: [
      {
        root: {
          ...artifact(firstId, "First"),
          status: UNRECOGNIZED_STORED_STATUS,
        },
        children: [],
      },
      { root: artifact(secondId, "Second"), children: [] },
    ],
  };

  it("submits no move into the previous group for a row whose current status is unrecognized, while a recognized row still moves", async () => {
    mount("group=status", unrecognizedFirstTree);
    const unrecognizedHandle = within(row(firstId)).getByRole("button", {
      name: manualReorderHandleLabel("First"),
    });
    fireEvent.keyDown(unrecognizedHandle, {
      key: "ArrowUp",
      ctrlKey: true,
      shiftKey: true,
    });
    fireEvent.keyDown(
      within(row(secondId)).getByRole("button", {
        name: manualReorderHandleLabel("Second"),
      }),
      { key: "ArrowDown", ctrlKey: true, shiftKey: true }
    );

    await waitFor(() => expect(mocks.placement).toHaveBeenCalledTimes(1));
    expect(mocks.placement.mock.calls[0]?.[0]).toMatchObject({
      sourceArtifactIds: [secondId],
      source: ProjectArtifactPlacementSource.Keyboard,
    });
  });

  it.each([
    ["ArrowDown", ProjectArtifactPlacementPosition.After, secondId],
    ["ArrowRight", ProjectArtifactPlacementPosition.Inside, ZERO_ID],
  ] as const)(
    "keeps the handle on an unrecognized-status row grouped by Status: Ctrl+%s submits a placement that carries no status",
    async (key, position, targetArtifactId) => {
      mount("group=status", {
        ...unrecognizedFirstTree,
        nodes: [
          { root: artifact(ZERO_ID, "Zero"), children: [] },
          ...unrecognizedFirstTree.nodes,
        ],
      });

      fireEvent.keyDown(
        within(row(firstId)).getByRole("button", {
          name: manualReorderHandleLabel("First"),
        }),
        { key, ctrlKey: true }
      );

      await waitFor(() => expect(mocks.placement).toHaveBeenCalledTimes(1));
      expect(
        Object.keys(mocks.placement.mock.calls[0]?.[0] ?? {}).sort()
      ).toEqual([
        "destinationProjectId",
        "expectedProjectVersions",
        "position",
        "source",
        "sourceArtifactIds",
        "targetArtifactId",
      ]);
      expect(mocks.placement.mock.calls[0]?.[0]).toMatchObject({
        sourceArtifactIds: [firstId],
        position,
        targetArtifactId,
        source: ProjectArtifactPlacementSource.Keyboard,
      });
    }
  );

  it("submits no move for a recognized row while an unrecognized-status row is also selected, then moves it once alone", async () => {
    mount("group=status", unrecognizedFirstTree);
    toggleRowSelection("First");
    toggleRowSelection("Second");
    const secondHandle = within(row(secondId)).getByRole("button", {
      name: manualReorderHandleLabel("Second"),
    });

    fireEvent.keyDown(secondHandle, {
      key: "ArrowDown",
      ctrlKey: true,
      shiftKey: true,
    });
    toggleRowSelection("First");
    fireEvent.keyDown(secondHandle, {
      key: "ArrowDown",
      ctrlKey: true,
      shiftKey: true,
    });

    await waitFor(() => expect(mocks.placement).toHaveBeenCalledTimes(1));
    expect(mocks.placement.mock.calls[0]?.[0]).toMatchObject({
      sourceArtifactIds: [secondId],
      source: ProjectArtifactPlacementSource.Keyboard,
    });
  });
});

function toggleRowSelection(name: string) {
  toggleRowByName(name);
}

function mountAtWidth(width: number) {
  Object.defineProperty(globalThis.window, "innerWidth", {
    configurable: true,
    value: width,
  });
  restoreContainerWidth = stubContainerWidthPx(width);
  mount("group=none", tree, "all", undefined, []);
  screen.getByRole("treegrid");
}

function row(id: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(
    `[data-grid-row-id="${id}"]`
  );
  if (!element) {
    throw new Error(`Expected rendered row ${id}`);
  }
  return element;
}

function toggleRowByName(name: string) {
  const lead = screen
    .getAllByText(new RegExp(name))
    .map((node) => node.closest<HTMLElement>("[data-grid-lead-cell]"))
    .find((cell) => cell !== null);
  if (!lead) {
    throw new Error(`Expected a row named ${name}`);
  }
  fireEvent.click(lead, { metaKey: true });
}
