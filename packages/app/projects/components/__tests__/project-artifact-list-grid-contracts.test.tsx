import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { Priority } from "@repo/api/src/types/common";
import { priorityTriggerLabel } from "@repo/app/documents/components/artifact-field-menus";
import { render } from "@repo/app/shared/test-fixtures/render-with-nav";
import { priorityLabel } from "@repo/design-system/lib/priority-order";
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ComponentProps, isValidElement } from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { NO_PRIORITY_LABEL } from "../../../documents/lib/group-by";
import { ARTIFACT_GROUP_NO_VALUE } from "../../../shared/components/generic-artifact-surface/preview/components/artifact-list-grouping";
import { LIST_TOOLBAR_FILTER_LABEL } from "../../../shared/components/list-toolbar-copy";
import { openFilterFields } from "../../../shared/test-fixtures/toolbar-popover";
import { PROJECT_LIST_PRIORITY_COLUMN_ID } from "../../lib/project-artifact-board-list-filters";
import { ProjectArtifactBoardField } from "../project-artifact-board";
import { renderProjectBoardField } from "../project-artifact-board-fields";
import type { ProjectArtifactListBoard } from "../project-artifact-list-board";
import { projectArtifactPriorityColumn } from "../project-artifact-priority-column";
import {
  contextOf,
  field,
  item,
} from "./support/project-artifact-board-fields-fixtures";
import {
  artifact,
  currentProjectArtifactListView as currentView,
  firstId,
  mountProjectArtifactList as mount,
  projectArtifactListMocks,
  resetProjectArtifactListMocks,
  secondId,
  tree,
} from "./support/project-artifact-list-live-harness";

const mocks = projectArtifactListMocks();

beforeEach(resetProjectArtifactListMocks);

describe("Project Detail Priority facet (ISS-13389)", () => {
  const corpus = {
    ...tree,
    nodes: [
      {
        root: { ...artifact(firstId, "Prioritized"), priority: Priority.High },
        children: [],
      },
      { root: artifact(secondId, "Unprioritized"), children: [] },
    ],
  };

  function priorityFacet() {
    const group = currentView().controller.columnFilterGroups.find(
      (candidate) => candidate.id === PROJECT_LIST_PRIORITY_COLUMN_ID
    );
    if (!group || group.kind === "range") {
      throw new Error("Expected the Priority facet");
    }
    return group;
  }

  it("offers No priority for the row with none, and picking it keeps only that row", () => {
    mount("group=none", corpus);

    expect(priorityFacet().options).toContainEqual({
      id: ARTIFACT_GROUP_NO_VALUE,
      label: NO_PRIORITY_LABEL,
    });
    act(() => priorityFacet().onToggle(ARTIFACT_GROUP_NO_VALUE));

    expect(
      currentView().controller.matchingArtifacts.map((row) => row.id)
    ).toEqual([secondId]);
  });

  it("offers No priority under the toolbar's Filters, Add filter, Priority menu, and picking it keeps only that row", async () => {
    mocks.realView = true;
    const loweredId = "66666666-6666-4666-8666-666666666666";
    mount("group=none", {
      ...corpus,
      nodes: [
        ...corpus.nodes,
        {
          root: { ...artifact(loweredId, "Lowered"), priority: Priority.Low },
          children: [],
        },
      ],
    });
    const user = userEvent.setup();

    await openFilterFields(user, LIST_TOOLBAR_FILTER_LABEL);
    await user.click(
      await screen.findByRole("menuitem", {
        name: projectArtifactPriorityColumn().label,
      })
    );
    await user.click(
      await screen.findByRole("menuitem", { name: NO_PRIORITY_LABEL })
    );

    await waitFor(() =>
      expect(
        currentView().controller.matchingArtifacts.map((row) => row.id)
      ).toEqual([secondId])
    );
  });
});

describe("Project Detail priority edit surface (ISS-13393)", () => {
  const corpus = {
    ...tree,
    nodes: [
      {
        root: { ...artifact(firstId, "Prioritized"), priority: Priority.High },
        children: [],
      },
    ],
  };

  async function pickUrgent() {
    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", {
        name: priorityTriggerLabel(Priority.High),
      })
    );
    await user.click(
      await screen.findByRole("menuitem", {
        name: priorityLabel(Priority.Urgent),
      })
    );
  }

  it("writes a grid cell pick with the inline-cell surface", async () => {
    mount("group=none", corpus);
    const [row] = currentView().controller.artifacts;
    const cell =
      row &&
      currentView().host.renderCell?.(PROJECT_LIST_PRIORITY_COLUMN_ID, row);
    if (!isValidElement(cell)) {
      throw new Error("Expected the Priority cell");
    }
    cleanup();
    render(cell);

    await pickUrgent();

    expect(mocks.update.mock.calls).toStrictEqual([
      [
        {
          id: firstId,
          priority: Priority.Urgent,
          surface: ArtifactStatusEditSurface.InlineCell,
        },
      ],
    ]);
  });

  it("writes a board card pick with no surface, as the board did before", async () => {
    mocks.realView = true;
    mount("group=status&layout=board", corpus);
    const board: ComponentProps<typeof ProjectArtifactListBoard> | undefined =
      mocks.portableBoard.mock.lastCall?.[0];
    const priorityField =
      board &&
      renderProjectBoardField(
        item(firstId),
        field(ProjectArtifactBoardField.Priority),
        contextOf(corpus, board.editHandlers)
      );
    if (!priorityField) {
      throw new Error("Expected the board Priority field");
    }
    cleanup();
    render(priorityField);

    await pickUrgent();

    expect(mocks.update.mock.calls).toStrictEqual([
      [{ id: firstId, priority: Priority.Urgent }],
    ]);
  });
});
