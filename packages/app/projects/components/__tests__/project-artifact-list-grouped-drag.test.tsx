import { ARTIFACT_STATUS_ROOT } from "@repo/api/src/types/artifact-status";
import { IssueStatus } from "@repo/api/src/types/document";
import {
  ProjectArtifactPlacementPosition,
  ProjectArtifactPlacementSource,
} from "@repo/api/src/types/project-artifact-placement";
import type { ProjectTreeDetailsResponse } from "@repo/api/src/types/project-tree";
import { BULK_REORDER_ACTION_LABEL } from "@repo/app/shared/bulk-actions/bulk-selection-copy";
import { manualReorderHandleLabel } from "@repo/app/shared/lib/manual-reorder-handle-label";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  artifact,
  childArtifact,
  currentProjectArtifactListView as currentView,
  firstId,
  mountProjectArtifactList as mount,
  projectArtifactListMocks,
  resetProjectArtifactListMocks,
  secondId,
  showCompletedProjectArtifacts,
} from "./support/project-artifact-list-live-harness";

const mocks = projectArtifactListMocks();
const thirdId = "77777777-7777-4777-8777-777777777777";
const annId = "88888888-8888-4888-8888-888888888888";
const bobId = "99999999-9999-4999-8999-999999999999";

const person = (id: string, firstName: string) => ({
  id,
  firstName,
  lastName: "Tester",
  email: `${firstName.toLowerCase()}@example.test`,
  avatarUrl: null,
});

const groupedTree: ProjectTreeDetailsResponse = {
  nodes: [
    {
      root: {
        ...artifact(firstId, "First"),
        assigneeId: annId,
        assignee: person(annId, "Ann"),
      },
      children: [],
    },
    {
      root: {
        ...artifact(secondId, "Second"),
        assigneeId: annId,
        assignee: person(annId, "Ann"),
      },
      children: [],
    },
    {
      root: {
        ...artifact(thirdId, "Third"),
        status: IssueStatus.Done,
        assigneeId: bobId,
        assignee: person(bobId, "Bob"),
      },
      children: [],
    },
  ],
  externalParents: [],
  projectVersion: "version-from-rendered-tree",
  hierarchyRevision: "hierarchy-from-rendered-tree",
};

function dragRow(sourceTitle: string, targetId: string, clientY: number) {
  const target = document.querySelector<HTMLElement>(
    `[data-grid-row-id="${targetId}"]`
  );
  if (!target) {
    throw new Error("Expected the destination grid row");
  }
  dragRowOnto(sourceTitle, target, clientY);
}

function dragRowOnto(
  sourceTitle: string,
  target: HTMLElement,
  clientY: number
) {
  const handle = screen.getByRole("button", {
    name: manualReorderHandleLabel(sourceTitle),
  });
  vi.spyOn(target, "getBoundingClientRect").mockReturnValue(
    DOMRect.fromRect({ x: 0, y: 0, width: 600, height: 40 })
  );
  const values = new Map<string, string>();
  const dataTransfer = {
    dropEffect: "none",
    effectAllowed: "none",
    getData: (type: string) => values.get(type) ?? "",
    setData: (type: string, value: string) => values.set(type, value),
    types: [] as string[],
  };
  fireEvent.dragStart(handle, { clientX: 0, dataTransfer });
  fireEvent.dragOver(target, { clientX: 0, clientY, dataTransfer });
  fireEvent.drop(target, { clientX: 0, clientY, dataTransfer });
}

beforeEach(() => {
  globalThis.localStorage.clear();
  resetProjectArtifactListMocks();
  mocks.realView = true;
  showCompletedProjectArtifacts();
});

describe.each(["owner", "status"])(
  "ProjectArtifactList grouped drag by %s with manual ordering on (ISS-13043 AC-1)",
  (group) => {
    it("reorders a row within its group by drag", async () => {
      mount(`group=${group}`, groupedTree);
      await screen.findByRole("button", {
        name: manualReorderHandleLabel("First"),
      });

      dragRow("First", secondId, 30);

      await waitFor(() => expect(mocks.placement).toHaveBeenCalledTimes(1));
      expect(mocks.placement).toHaveBeenCalledWith(
        expect.objectContaining({
          sourceArtifactIds: [firstId],
          position: ProjectArtifactPlacementPosition.After,
          targetArtifactId: secondId,
          source: ProjectArtifactPlacementSource.Pointer,
        })
      );
    });

    it("drops a row on a row of another group through the group-drop contract", async () => {
      mount(`group=${group}`, groupedTree);
      await screen.findByRole("button", {
        name: manualReorderHandleLabel("First"),
      });

      dragRow("First", thirdId, 30);

      await waitFor(() => expect(mocks.placement).toHaveBeenCalledTimes(1));
      expect(mocks.placement).toHaveBeenCalledWith(
        expect.objectContaining({
          sourceArtifactIds: [firstId],
          targetArtifactId: thirdId,
          rootUpdates: expect.any(Object),
        })
      );
    });
  }
);

describe.each(["owner", "status"])(
  "ProjectArtifactList grouped drop on a group band by %s (ISS-13043 AC-1)",
  (group) => {
    it("moves the row to the other group through applyGroupDrop", async () => {
      mount(`group=${group}`, groupedTree);
      await screen.findByRole("button", {
        name: manualReorderHandleLabel("First"),
      });
      const headers = Array.from(
        document.querySelectorAll<HTMLElement>("[data-grid-group-header]")
      );
      const header = headers.find((candidate) =>
        group === "owner"
          ? candidate.textContent?.includes("Bob")
          : candidate.textContent?.includes("Done")
      );
      if (!header) {
        throw new Error(
          `Expected the destination group header in ${headers.map((h) => h.textContent).join(" | ")}`
        );
      }

      dragRowOnto("First", header, 10);

      await waitFor(() => expect(mocks.placement).toHaveBeenCalledTimes(1));
      expect(mocks.placement).toHaveBeenCalledWith(
        expect.objectContaining({
          sourceArtifactIds: [firstId],
          position: ProjectArtifactPlacementPosition.Root,
          rootUpdates: expect.any(Object),
        })
      );
    });
  }
);

const childId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const nestedTree: ProjectTreeDetailsResponse = {
  ...groupedTree,
  nodes: groupedTree.nodes.map((node) =>
    node.root.id === firstId
      ? { ...node, children: [childArtifact(childId, "Child", firstId, 1)] }
      : node
  ),
};

async function expandFirst() {
  fireEvent.click(await screen.findByRole("button", { name: "Expand First" }));
  await screen.findByRole("button", {
    name: manualReorderHandleLabel("Child"),
  });
}

function statusHeader(label: string): HTMLElement {
  const header = Array.from(
    document.querySelectorAll<HTMLElement>("[data-grid-group-header]")
  ).find((candidate) => candidate.textContent?.includes(label));
  if (!header) {
    throw new Error(`Expected the ${label} group header`);
  }
  return header;
}

const UNRECOGNIZED_STORED_STATUS = "NOT_A_STATUS";
const unrecognizedFirstTree: ProjectTreeDetailsResponse = {
  ...groupedTree,
  nodes: groupedTree.nodes.map((node) =>
    node.root.id === firstId
      ? { ...node, root: { ...node.root, status: UNRECOGNIZED_STORED_STATUS } }
      : node
  ),
};

function selectRows(...names: string[]) {
  for (const name of names) {
    toggleRowByName(name);
  }
}

function groupHeader(label: string): HTMLElement {
  return statusHeader(label);
}

describe("ProjectArtifactList group drop of a mixed selection (ISS-13508)", () => {
  it("submits no move into a status group while the selection holds an unrecognized-status row, then moves the recognized row once it is the only one selected", async () => {
    mount("group=status", unrecognizedFirstTree);
    await screen.findByRole("button", {
      name: manualReorderHandleLabel("Second"),
    });
    selectRows("First", "Second");

    dragRowOnto("Second", groupHeader("Done"), 10);
    selectRows("First");
    dragRowOnto("Second", groupHeader("Done"), 10);

    await waitFor(() => expect(mocks.placement).toHaveBeenCalledTimes(1));
    expect(mocks.placement).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceArtifactIds: [secondId],
        rootUpdates: expect.objectContaining({ status: IssueStatus.Done }),
      })
    );
  });

  it("moves an all-recognized selection into a status group", async () => {
    mount("group=status", groupedTree);
    await screen.findByRole("button", {
      name: manualReorderHandleLabel("Second"),
    });
    selectRows("First", "Second");

    dragRowOnto("Second", groupHeader("Done"), 10);

    await waitFor(() => expect(mocks.placement).toHaveBeenCalledTimes(1));
    expect(mocks.placement).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceArtifactIds: [firstId, secondId],
        rootUpdates: expect.objectContaining({ status: IssueStatus.Done }),
      })
    );
  });

  it("still moves a mixed selection into a group that changes no status", async () => {
    mount("group=owner", unrecognizedFirstTree);
    await screen.findByRole("button", {
      name: manualReorderHandleLabel("Second"),
    });
    selectRows("First", "Second");

    dragRowOnto("Second", groupHeader("Bob"), 10);

    await waitFor(() => expect(mocks.placement).toHaveBeenCalledTimes(1));
    expect(mocks.placement).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceArtifactIds: [firstId, secondId],
        rootUpdates: expect.objectContaining({ assigneeId: bobId }),
      })
    );
  });
});

describe("ProjectArtifactList drop targets for a mixed selection (ISS-13508)", () => {
  function selectedMove(tree: ProjectTreeDetailsResponse) {
    mount("group=status", tree);
    act(() =>
      currentView().controller.setSelectedArtifactIds(
        new Set([firstId, secondId])
      )
    );
    const view = currentView();
    const rows = view.controller.matchingArtifacts;
    const second = rows.find((candidate) => candidate.id === secondId);
    const third = rows.find((candidate) => candidate.id === thirdId);
    if (!(second && third)) {
      throw new Error("Expected the dragged row and the destination row");
    }
    return { host: view.host, second, third };
  }

  it("reports the Done status group not droppable while an unrecognized-status row is also selected", () => {
    const { host, second } = selectedMove(unrecognizedFirstTree);

    expect(
      host.canGroupDrop?.(second, "status", ARTIFACT_STATUS_ROOT.Done)
    ).toBe(false);
  });

  it("reports the Done status group droppable for an all-recognized selection", () => {
    const { host, second } = selectedMove(groupedTree);

    expect(
      host.canGroupDrop?.(second, "status", ARTIFACT_STATUS_ROOT.Done)
    ).toBe(true);
  });

  it("lets the dragged row start a reorder while an unrecognized-status row is also selected, and asks first", () => {
    const { host, second, third } = selectedMove(unrecognizedFirstTree);

    expect(host.rowPlacement?.canDrop(second, third, "after", new Set())).toBe(
      true
    );
    act(() => host.rowPlacement?.onDrop(second, third, "after", new Set()));

    expect(
      within(screen.getByRole("dialog")).getByRole("heading")
    ).toHaveTextContent(BULK_REORDER_ACTION_LABEL);
    expect(mocks.placement).not.toHaveBeenCalled();
  });

  it("reports a row in another status group a hierarchy target for an all-recognized selection", () => {
    const { host, second, third } = selectedMove(groupedTree);

    expect(host.rowPlacement?.canDrop(second, third, "after", new Set())).toBe(
      true
    );
  });

  it.each(["before", "after"] as const)(
    "still sends a placement write for a drop %s a row (ISS-13479 v6)",
    async (position) => {
      const { host, second, third } = selectedMove(groupedTree);

      act(() => host.rowPlacement?.onDrop(second, third, position, new Set()));

      await waitFor(() => expect(mocks.placement).toHaveBeenCalledTimes(1));
      expect(mocks.placement).toHaveBeenCalledWith(
        expect.objectContaining({ position, targetArtifactId: thirdId })
      );
    }
  );
});

describe("ProjectArtifactList grouped drop of a nested row (ISS-13056)", () => {
  it("lands a nested row in the group whose header it is dropped on, as a root with that status", async () => {
    mount("group=status", nestedTree);
    await expandFirst();

    dragRowOnto("Child", statusHeader("Done"), 10);

    await waitFor(() => expect(mocks.placement).toHaveBeenCalledTimes(1));
    expect(mocks.placement).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceArtifactIds: [childId],
        position: ProjectArtifactPlacementPosition.Root,
        rootUpdates: expect.objectContaining({ status: IssueStatus.Done }),
      })
    );
  });

  it("marks the header as the target while a nested row is over it", async () => {
    mount("group=status", nestedTree);
    await expandFirst();
    const handle = screen.getByRole("button", {
      name: manualReorderHandleLabel("Child"),
    });
    const header = statusHeader("Done");
    const dataTransfer = {
      dropEffect: "none",
      effectAllowed: "none",
      getData: () => "",
      setData: vi.fn(),
      types: [] as string[],
    };
    fireEvent.dragStart(handle, { clientX: 0, dataTransfer });
    fireEvent.dragOver(header, { clientX: 0, clientY: 10, dataTransfer });

    expect(header.querySelector("[data-grid-group-toggle]")).toHaveAttribute(
      "data-group-drop",
      "target"
    );
  });

  it("lands a mixed selection of a root and a nested row in the dropped group", async () => {
    mount("group=status", nestedTree);
    await expandFirst();
    for (const name of ["Second", "Child"]) {
      toggleRowByName(name);
    }

    dragRowOnto("Child", statusHeader("Done"), 10);

    await waitFor(() => expect(mocks.placement).toHaveBeenCalledTimes(1));
    expect(mocks.placement).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceArtifactIds: expect.arrayContaining([secondId, childId]),
        position: ProjectArtifactPlacementPosition.Root,
        rootUpdates: expect.objectContaining({ status: IssueStatus.Done }),
      })
    );
  });
});

describe("ProjectArtifactList drag chip count (ISS-13056)", () => {
  function startDragOf(title: string) {
    fireEvent.dragStart(
      screen.getByRole("button", { name: manualReorderHandleLabel(title) }),
      {
        clientX: 0,
        dataTransfer: {
          dropEffect: "none",
          effectAllowed: "none",
          getData: () => "",
          setData: vi.fn(),
          setDragImage: vi.fn(),
          types: [] as string[],
        },
      }
    );
    return screen.getByTestId("drag-preview-chip");
  }

  it("shows the selection's count when a selected row is dragged with others", async () => {
    mount("group=status", groupedTree);
    await screen.findByRole("button", {
      name: manualReorderHandleLabel("First"),
    });
    for (const name of ["First", "Second"]) {
      toggleRowByName(name);
    }

    const chip = startDragOf("First");

    expect(chip.querySelector("[data-drag-preview-count]")).toHaveTextContent(
      "2"
    );
  });

  it("shows no count for a single-row drag", async () => {
    mount("group=status", groupedTree);
    await screen.findByRole("button", {
      name: manualReorderHandleLabel("First"),
    });

    const chip = startDragOf("First");

    expect(chip).toHaveTextContent("First");
    expect(chip.querySelector("[data-drag-preview-count]")).toBeNull();
  });
});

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
