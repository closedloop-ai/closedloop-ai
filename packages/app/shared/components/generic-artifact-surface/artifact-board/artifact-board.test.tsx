import { UNASSIGNED_ASSIGNEE_LABEL } from "@repo/app/shared/lib/user-utils";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ArtifactBoard } from "./artifact-board";
import {
  ARTIFACT_BOARD_CARD_TITLE_TEXT_CLASS,
  ArtifactBoardCardAssignee,
} from "./artifact-board-card";
import {
  ArtifactBoardDropPosition,
  ArtifactBoardFieldSlot,
  type ArtifactBoardItem,
  ArtifactBoardMutationState,
  ArtifactBoardSelectionIntent,
} from "./artifact-board-model";

const root: ArtifactBoardItem = {
  fieldValues: { owner: "Ada", status: "Todo" },
  id: "root",
  laneId: "todo",
  parentId: null,
  rootId: "root",
  slug: "ISS-1",
  title: "Root issue",
  typeLabel: "Issue",
};
const child: ArtifactBoardItem = {
  ...root,
  id: "child",
  parentId: "root",
  rootId: "root",
  slug: "ISS-2",
  title: "Hidden child",
};
const secondRoot: ArtifactBoardItem = {
  ...root,
  id: "second",
  rootId: "second",
  slug: "PRD-1",
  title: "Second root",
};

function renderBoard(
  overrides: Partial<Parameters<typeof ArtifactBoard>[0]> = {}
) {
  const onMove = vi.fn();
  const onOpen = vi.fn();
  const onSelectionChange = vi.fn();
  render(
    <ArtifactBoard
      feedback={{ state: ArtifactBoardMutationState.Idle }}
      fields={[
        { id: "status", label: "Status", slot: ArtifactBoardFieldSlot.Detail },
        { id: "owner", label: "Owner", slot: ArtifactBoardFieldSlot.Start },
      ]}
      getDropTargetLabel={(target) => `${target.position} ${target.laneId}`}
      items={[root, child, secondRoot]}
      lanes={[{ id: "todo", label: "Todo", rootIds: ["root", "second"] }]}
      onMove={onMove}
      onOpen={onOpen}
      onSelectionChange={onSelectionChange}
      primaryGroupFieldId="status"
      secondaryGroupFieldId={null}
      selectedIds={[]}
      visibleFieldIds={["status", "owner"]}
      {...overrides}
    />
  );
  return { onMove, onOpen, onSelectionChange };
}

describe("PRD-724 AC-001/AC-003 Artifact Board rendering", () => {
  it("ISS-13111 loads a counted keyset lane before any scroll event", async () => {
    const onLaneNearEnd = vi.fn();
    renderBoard({
      items: [],
      lanes: [{ count: 3, id: "todo", label: "Todo", rootIds: [] }],
      loadLanePagesOnMount: true,
      onLaneNearEnd,
    });

    await waitFor(() => expect(onLaneNearEnd).toHaveBeenCalledWith("todo"));
  });

  it("shows a counted lane's unloaded cards as loading, and a zero-count lane as empty", () => {
    renderBoard({
      items: [],
      laneLoadingLabel: "Loading lane",
      lanes: [
        { count: 12, id: "todo", label: "Todo", rootIds: [] },
        { count: 0, id: "done", label: "Done", rootIds: [] },
      ],
    });
    const counted = screen.getByRole("group", { name: "Todo" });
    expect(counted.querySelector('[aria-busy="true"]')).toHaveTextContent(
      "Loading lane"
    );
    expect(
      counted.querySelector("[data-artifact-board-drop-target]")
    ).not.toHaveClass("border-dashed");
    const empty = screen.getByRole("group", { name: "Done" });
    expect(empty.querySelector('[aria-busy="true"]')).toBeNull();
    expect(
      empty.querySelector("[data-artifact-board-drop-target]")
    ).toHaveClass("border-dashed");
  });

  it("renders root cards only and omits the primary grouped field", () => {
    renderBoard();
    expect(
      screen
        .getAllByRole("group")
        .filter((element) => element.hasAttribute("data-artifact-board-card"))
    ).toHaveLength(2);
    expect(screen.queryByText("Hidden child")).not.toBeInTheDocument();
    expect(
      document.querySelector('[data-artifact-board-field="status"]')
    ).toBeNull();
    expect(
      document.querySelector('[data-artifact-board-field="owner"]')
    ).not.toBeNull();
  });

  it("ISS-14155 contains a long unbroken title token inside the card and keeps the full accessible title", () => {
    const longTitle = `Fix [gdn-payload:${"a1b2c3d4".repeat(12)}] drift`;
    renderBoard({
      items: [{ ...root, title: longTitle }, secondRoot],
    });
    const title = screen.getByRole("button", { name: longTitle });
    const text = title.querySelector("span");
    expect(text?.textContent).toBe(longTitle);
    expect(text?.className).toBe(ARTIFACT_BOARD_CARD_TITLE_TEXT_CLASS);
  });

  it("opens from the title while unused card surface selects", async () => {
    const user = userEvent.setup();
    const { onOpen, onSelectionChange } = renderBoard();
    await user.click(screen.getByRole("button", { name: "Root issue" }));
    expect(onOpen).toHaveBeenCalledWith(root);
    expect(onSelectionChange).not.toHaveBeenCalled();

    await user.click(
      document.querySelector('[data-artifact-board-card="root"]') as HTMLElement
    );
    expect(onSelectionChange).toHaveBeenCalledWith(
      "root",
      ArtifactBoardSelectionIntent.Replace
    );
  });

  it.each([
    { key: "z", metaKey: true },
    { key: "z", ctrlKey: true },
    { key: "k", metaKey: true },
    { key: "k", ctrlKey: true },
  ])("preserves document shortcuts from nested controls: %j", (shortcut) => {
    const listener = vi.fn();
    document.addEventListener("keydown", listener);
    try {
      const { onSelectionChange } = renderBoard();
      fireEvent.keyDown(
        screen.getByRole("button", { name: "Root issue" }),
        shortcut
      );
      expect(listener).toHaveBeenCalledOnce();
      expect(onSelectionChange).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener("keydown", listener);
    }
  });

  it.each(["Enter", " "])(
    "keeps nested control activation out of drag sensors: %s",
    (key) => {
      const listener = vi.fn();
      document.addEventListener("keydown", listener);
      try {
        const { onSelectionChange } = renderBoard();
        fireEvent.keyDown(screen.getByRole("button", { name: "Root issue" }), {
          key,
        });
        expect(listener).not.toHaveBeenCalled();
        expect(onSelectionChange).not.toHaveBeenCalled();
      } finally {
        document.removeEventListener("keydown", listener);
      }
    }
  );

  it("selects from the card keyboard surface without opening the title", () => {
    const { onOpen, onSelectionChange } = renderBoard();
    const card = document.querySelector(
      '[data-artifact-board-card="root"]'
    ) as HTMLElement;
    fireEvent.keyDown(card, { key: "Enter" });
    expect(onSelectionChange).toHaveBeenCalledWith(
      "root",
      ArtifactBoardSelectionIntent.Replace
    );
    expect(onOpen).not.toHaveBeenCalled();
  });
});

describe("PRD-724 AC-002/AC-004 movement and authority", () => {
  it("extends the lane-end drop target into whitespace below the last root", () => {
    renderBoard();
    expect(
      document.querySelector(
        '[data-artifact-board-drop-target="artifact-board-drop:todo:end:lane"]'
      )
    ).toHaveClass("grow");
  });

  it("uses the same selected-root descriptor for a keyboard-accessible menu move", async () => {
    const user = userEvent.setup();
    const { onMove } = renderBoard({
      renderActions: (_item, move) => (
        <button
          onClick={() =>
            move({ laneId: "todo", position: ArtifactBoardDropPosition.End })
          }
          type="button"
        >
          Move card
        </button>
      ),
      selectedIds: ["root", "second"],
    });
    await user.click(screen.getAllByRole("button", { name: "Move card" })[0]!);
    expect(onMove).toHaveBeenCalledWith({
      rootIds: ["root", "second"],
      sourceLaneId: "todo",
      target: { laneId: "todo", position: ArtifactBoardDropPosition.End },
    });
  });

  it("disables the drag origin for source-managed artifacts", () => {
    renderBoard({ canMoveItem: () => false });
    const card = document.querySelector(
      '[data-artifact-board-card="root"]'
    ) as HTMLElement;
    expect(
      card.closest('[data-artifact-board-drag-disabled="true"]')
    ).not.toBeNull();
  });

  it("CT-18 routes a denied menu/keyboard target to one rejection result", async () => {
    const user = userEvent.setup();
    const onMoveRejected = vi.fn();
    const { onMove } = renderBoard({
      canMoveItemToTarget: () => false,
      onMoveRejected,
      renderActions: (_item, move) => (
        <button
          onClick={() =>
            move({ laneId: "todo", position: ArtifactBoardDropPosition.End })
          }
          type="button"
        >
          Move card
        </button>
      ),
    });

    await user.click(screen.getAllByRole("button", { name: "Move card" })[0]!);
    expect(onMove).not.toHaveBeenCalled();
    expect(onMoveRejected).toHaveBeenCalledWith(root, {
      laneId: "todo",
      position: ArtifactBoardDropPosition.End,
    });
  });

  it("exposes an empty-lane insertion slot", () => {
    renderBoard({
      lanes: [
        { id: "todo", label: "Todo", rootIds: ["root", "second"] },
        { id: "done", label: "Done", rootIds: [] },
      ],
    });
    expect(
      document.querySelector('[data-artifact-board-drop-target*="done:end"]')
    ).not.toBeNull();
  });
});

describe("ISS-14524 board card metadata row", () => {
  it("draws the owner avatar and updated at the row start and priority at the far end, naming the owner only on the avatar", () => {
    renderBoard({
      fields: [
        { id: "owner", label: "Owner", slot: ArtifactBoardFieldSlot.Start },
        { id: "updated", label: "Updated", slot: ArtifactBoardFieldSlot.Start },
        { id: "priority", label: "Priority", slot: ArtifactBoardFieldSlot.End },
      ],
      items: [
        {
          ...root,
          fieldValues: { owner: "Ada", priority: "High", updated: "Yesterday" },
        },
      ],
      lanes: [{ id: "todo", label: "Todo", rootIds: ["root"] }],
      renderField: (item, field) =>
        field.id === "owner" ? (
          <ArtifactBoardCardAssignee
            person={{ name: String(item.fieldValues.owner) }}
          />
        ) : (
          String(item.fieldValues[field.id])
        ),
      visibleFieldIds: ["owner", "updated", "priority"],
    });

    const avatar = screen.getByRole("img", { name: "Ada" });
    expect(screen.queryByText("Ada")).toBeNull();
    const owner = avatar.closest("[data-artifact-board-field]");
    const updated = document.querySelector(
      '[data-artifact-board-field="updated"]'
    );
    const priority = document.querySelector(
      '[data-artifact-board-field="priority"]'
    );
    expect(owner?.getAttribute("data-artifact-board-field")).toBe("owner");
    expect(owner?.nextElementSibling).toBe(updated);
    expect(priority?.parentElement).toHaveClass("ml-auto");
    expect(priority?.parentElement?.contains(updated)).toBe(false);
  });

  it("names an unassigned card's avatar Unassigned", () => {
    render(<ArtifactBoardCardAssignee person={null} />);
    expect(
      screen.getByRole("img", { name: UNASSIGNED_ASSIGNEE_LABEL })
    ).toBeInTheDocument();
  });
});
