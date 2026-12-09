// @vitest-environment jsdom

import { SortableSubtree } from "@repo/design-system/components/ui/sortable-subtree";
import { SESSION_REPLAY_BLOCK_SELECTOR } from "@repo/design-system/lib/vocabulary/session-replay-block";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DocumentsPlacementBody } from "../documents-placement-body";

const ROOT_ID = "11111111-1111-7111-8111-111111111111";
const TARGET_ID = "22222222-2222-7222-8222-222222222222";
const DROPPED_ANNOUNCEMENT = /was dropped/;

describe("DocumentsPlacementBody", () => {
  it("keeps the original stack-rank announcement when manual placement is off", async () => {
    const user = userEvent.setup();
    render(
      <DocumentsPlacementBody
        enabled
        itemIds={[ROOT_ID]}
        manualPlacementEnabled={false}
        onDragEnd={vi.fn()}
      >
        <SortableSubtree
          announcementLabel="Test PRD"
          handleLabel="Reorder row"
          id={ROOT_ID}
          renderRoot={({ buttonProps }) => <button {...buttonProps} />}
        />
      </DocumentsPlacementBody>
    );

    const handle = screen.getByRole("button", { name: "Reorder row" });
    handle.focus();
    await user.keyboard(" ");

    expect(
      screen.getByText(
        `Draggable item ${ROOT_ID} was moved over droppable area ${ROOT_ID}.`
      )
    ).toBeInTheDocument();
  });

  it("moves the shared chip freely with the pointer on both axes (ISS-13056)", async () => {
    const user = userEvent.setup();
    render(
      <DocumentsPlacementBody
        enabled
        itemIds={[ROOT_ID, TARGET_ID]}
        manualPlacementEnabled
        onDragEnd={vi.fn()}
      >
        <SortableSubtree
          announcementLabel="Source"
          handleLabel="Reorder source"
          id={ROOT_ID}
          renderRoot={({ buttonProps }) => <button {...buttonProps} />}
        />
        <SortableSubtree
          announcementLabel="Target"
          handleLabel="Reorder target"
          id={TARGET_ID}
          renderRoot={({ buttonProps }) => <button {...buttonProps} />}
        />
      </DocumentsPlacementBody>
    );
    const source = screen.getByRole("button", { name: "Reorder source" });
    await user.pointer([
      {
        keys: "[MouseLeft>]",
        target: source,
        coords: { clientX: 10, clientY: 20 },
      },
      { coords: { clientX: 30, clientY: 40 }, target: source },
      { coords: { clientX: 50, clientY: 60 }, target: source },
    ]);
    const chip = screen.getByTestId("drag-preview-chip");
    const left = Number.parseFloat(chip.style.left);
    const top = Number.parseFloat(chip.style.top);

    await user.pointer({
      coords: { clientX: 250, clientY: 160 },
      target: source,
    });

    expect(Number.parseFloat(chip.style.left) - left).toBe(200);
    expect(Number.parseFloat(chip.style.top) - top).toBe(100);
  });

  it.each([
    [new Set([ROOT_ID, TARGET_ID]), "2"],
    [new Set<string>(), null],
  ] as const)(
    "shows the moving rows' count on the shared chip (ISS-13056)",
    async (selectedIds, pill) => {
      const user = userEvent.setup();
      render(
        <DocumentsPlacementBody
          enabled
          itemIds={[ROOT_ID, TARGET_ID]}
          manualPlacementEnabled
          onDragEnd={vi.fn()}
          selectedIds={selectedIds}
        >
          <SortableSubtree
            announcementLabel="Source"
            handleLabel="Reorder source"
            id={ROOT_ID}
            renderRoot={({ buttonProps }) => <button {...buttonProps} />}
          />
          <SortableSubtree
            announcementLabel="Target"
            handleLabel="Reorder target"
            id={TARGET_ID}
            renderRoot={({ buttonProps }) => <button {...buttonProps} />}
          />
        </DocumentsPlacementBody>
      );
      const source = screen.getByRole("button", { name: "Reorder source" });
      await user.pointer([
        {
          keys: "[MouseLeft>]",
          target: source,
          coords: { clientX: 10, clientY: 20 },
        },
        { coords: { clientX: 30, clientY: 40 }, target: source },
      ]);
      const count = screen
        .getByTestId("drag-preview-chip")
        .querySelector("[data-drag-preview-count]");
      if (pill === null) {
        expect(count).toBeNull();
      } else {
        expect(count).toHaveTextContent(pill);
      }
    }
  );

  it("replay-blocks the chip carrying the dragged row's title (ISS-13467 DT-29)", async () => {
    const user = userEvent.setup();
    renderPlacement();
    const handle = screen.getByRole("button", { name: "Reorder row" });
    await user.pointer([
      {
        keys: "[MouseLeft>]",
        target: handle,
        coords: { clientX: 10, clientY: 20 },
      },
      { coords: { clientX: 30, clientY: 40 }, target: handle },
      { coords: { clientX: 50, clientY: 60 }, target: handle },
    ]);

    const chip = screen.getByTestId("drag-preview-chip");
    expect(chip).toHaveTextContent("Test PRD");
    expect(chip.closest(SESSION_REPLAY_BLOCK_SELECTOR)).not.toBeNull();
  });

  it("announces the row title without exposing its internal id", async () => {
    const user = userEvent.setup();
    renderPlacement();

    const handle = screen.getByRole("button", { name: "Reorder row" });
    handle.focus();
    await user.keyboard(" ");

    expect(
      screen.getByText(
        "Draggable item Test PRD was moved over droppable area Test PRD."
      )
    ).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(ROOT_ID))).toBeNull();
  });

  it("leaves drop settlement copy to the placement mutation", async () => {
    const user = userEvent.setup();
    const onDragEnd = vi.fn();
    renderPlacement(onDragEnd);

    const handle = screen.getByRole("button", { name: "Reorder row" });
    handle.focus();
    await user.keyboard(" ");
    await user.keyboard(" ");

    expect(onDragEnd).toHaveBeenCalledOnce();
    expect(screen.queryByText(DROPPED_ANNOUNCEMENT)).toBeNull();
  });
});

function renderPlacement(onDragEnd = vi.fn()) {
  return render(
    <DocumentsPlacementBody
      enabled
      itemIds={[ROOT_ID]}
      manualPlacementEnabled
      onDragEnd={onDragEnd}
    >
      <SortableSubtree
        announcementLabel="Test PRD"
        handleLabel="Reorder row"
        id={ROOT_ID}
        renderRoot={({ buttonProps }) => <button {...buttonProps} />}
      />
    </DocumentsPlacementBody>
  );
}
