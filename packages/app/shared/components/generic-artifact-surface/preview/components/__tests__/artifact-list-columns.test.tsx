// @vitest-environment jsdom

import { MIN_COLUMN_WIDTH_PX } from "@repo/design-system/lib/column-order";
import { ColumnFieldKind } from "@repo/design-system/lib/column-registry";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { PageUrlNavigation } from "../../../../../test-fixtures/page-url-navigation";
import { genericArtifacts } from "../../fixtures";
import {
  type ArtifactListColumnExtension,
  columnWidthBounds,
} from "../artifact-list-model";
import { GenericArtifactListShell } from "../artifact-shells";

const UNHIDEABLE_COLUMN: ArtifactListColumnExtension = {
  hideable: false,
  id: "pinned",
  kind: ColumnFieldKind.Custom,
  label: "Pinned",
  renderCell: () => null,
  width: columnWidthBounds(120),
};

const DEFAULT_HIDDEN_COLUMN: ArtifactListColumnExtension = {
  defaultHidden: true,
  id: "startsHidden",
  kind: ColumnFieldKind.Custom,
  label: "Starts hidden",
  renderCell: () => null,
  width: columnWidthBounds(120),
};

const LOCKED_COLUMN: ArtifactListColumnExtension = {
  id: "locked",
  kind: ColumnFieldKind.Custom,
  label: "Locked",
  movable: false,
  renderCell: () => null,
  resizable: false,
  sortable: true,
  width: columnWidthBounds(120),
};

const LOCKED_RESIZE_HANDLE = /^Resize Locked column,/;
const OWNER_RESIZE_HANDLE = /^Resize Owner column,/;
const RELATED_SESSIONS_RESIZE_HANDLE = /^Resize Related Sessions column,/;
const COMMENTS_MENU_ITEM = /^Comments/;
const OWNER_MENU_ITEM = /^Owner/;
const PINNED_MENU_ITEM = /^Pinned/;
const RUNNING_READ_ONLY_STATUS = /In progress, Running.*Set automatically/i;

function openColumnMenu(columnLabel: string): void {
  fireEvent.pointerDown(
    screen.getByLabelText(`${columnLabel} column options`),
    {
      button: 0,
      ctrlKey: false,
    }
  );
}

function renderedColumnIds(): string[] {
  return [
    ...document.querySelectorAll<HTMLElement>(
      '[role="columnheader"][data-column-id]'
    ),
  ]
    .map((header) => header.dataset.columnId ?? "")
    .filter((columnId) => columnId !== "__leading__");
}

function headerTrackString(): string {
  const headerRow = document
    .querySelector('[role="columnheader"][data-column-id]')
    ?.closest<HTMLElement>("[style*='grid-template-columns']");
  return headerRow?.style.gridTemplateColumns ?? "";
}

describe("generic artifact list columns", () => {
  beforeEach(() => {
    window.history.replaceState({}, "", "/");
  });

  it("paints one track per visible column at the width that column declares", () => {
    render(
      <GenericArtifactListShell
        artifacts={genericArtifacts}
        defaultVisibleColumnIds={[
          "owner",
          "status",
          "relatedSessions",
          "comments",
        ]}
        onOpenArtifact={() => undefined}
      />,
      { wrapper: PageUrlNavigation }
    );

    expect(renderedColumnIds()).toEqual([
      "owner",
      "status",
      "relatedSessions",
      "comments",
    ]);
    expect(headerTrackString()).toBe(
      `36px 280px 130px ${MIN_COLUMN_WIDTH_PX}px 220px 100px 40px`
    );
  });

  it("keeps the full read-only status and accessible name in the row", () => {
    render(
      <GenericArtifactListShell
        artifacts={genericArtifacts}
        defaultVisibleColumnIds={["status"]}
        onOpenArtifact={() => undefined}
      />,
      { wrapper: PageUrlNavigation }
    );

    expect(screen.getByText("Done")).toBeTruthy();
    expect(screen.getByText("Approved")).toBeTruthy();

    const running = screen.getByLabelText(RUNNING_READ_ONLY_STATUS);
    expect(running.textContent).toContain("In progress");
    expect(running.textContent).toContain("Running");
    expect(running.textContent).toContain(
      "Set automatically, so it cannot be changed here."
    );
    expect(running.classList.contains("flex-col")).toBe(true);
    expect(running.classList.contains("flex-wrap")).toBe(false);
    expect(
      screen
        .getByText("Set automatically, so it cannot be changed here.")
        .classList.contains("whitespace-nowrap")
    ).toBe(true);
  });

  it("drops a hidden column's track along with its header", () => {
    render(
      <GenericArtifactListShell
        artifacts={genericArtifacts}
        defaultVisibleColumnIds={["owner", "comments"]}
        onOpenArtifact={() => undefined}
      />,
      { wrapper: PageUrlNavigation }
    );

    expect(renderedColumnIds()).toEqual(["owner", "comments"]);
    expect(headerTrackString()).toBe("36px 280px 130px 100px 40px");
  });

  it("moves a column one RENDERED position when its neighbouring slot is hidden", async () => {
    render(
      <GenericArtifactListShell
        artifacts={genericArtifacts}
        defaultVisibleColumnIds={["owner", "status", "tags"]}
        onOpenArtifact={() => undefined}
      />,
      { wrapper: PageUrlNavigation }
    );
    expect(renderedColumnIds()).toEqual(["owner", "status", "tags"]);

    openColumnMenu("Tags");
    fireEvent.keyDown(await screen.findByText("Move column"), { key: "Enter" });
    fireEvent.click(await screen.findByText("Move left"));

    expect(renderedColumnIds()).toEqual(["owner", "tags", "status"]);
  });

  it("gives a re-shown column back its own remembered slot, not the end", async () => {
    render(
      <GenericArtifactListShell
        artifacts={genericArtifacts}
        defaultVisibleColumnIds={["owner", "status", "tags"]}
        onOpenArtifact={() => undefined}
      />,
      { wrapper: PageUrlNavigation }
    );

    openColumnMenu("Tags");
    fireEvent.keyDown(await screen.findByText("Move column"), { key: "Enter" });
    fireEvent.click(await screen.findByText("Move left"));
    expect(renderedColumnIds()).toEqual(["owner", "tags", "status"]);

    fireEvent.pointerDown(screen.getByRole("button", { name: "Options" }), {
      button: 0,
      ctrlKey: false,
    });
    fireEvent.click(
      await screen.findByRole("menuitem", { name: COMMENTS_MENU_ITEM })
    );

    expect(renderedColumnIds()).toEqual([
      "owner",
      "tags",
      "comments",
      "status",
    ]);
  });

  it("withholds move and resize from a column that declares them away", async () => {
    render(
      <GenericArtifactListShell
        additionalColumns={[LOCKED_COLUMN]}
        artifacts={genericArtifacts}
        defaultVisibleColumnIds={["owner", "locked"]}
        onOpenArtifact={() => undefined}
      />,
      { wrapper: PageUrlNavigation }
    );
    expect(renderedColumnIds()).toEqual(["owner", "locked"]);

    expect(screen.queryByLabelText(LOCKED_RESIZE_HANDLE)).toBeNull();
    expect(screen.getByLabelText(OWNER_RESIZE_HANDLE)).toBeTruthy();

    openColumnMenu("Locked");
    expect(await screen.findByText("Sort ascending")).toBeTruthy();
    expect(screen.queryByText("Move column")).toBeNull();

    openColumnMenu("Owner");
    expect(await screen.findByText("Move column")).toBeTruthy();
  });

  it("keeps Related Sessions resizable, as its preserved baseline declares", () => {
    render(
      <GenericArtifactListShell
        artifacts={genericArtifacts}
        defaultVisibleColumnIds={["owner", "relatedSessions"]}
        onOpenArtifact={() => undefined}
      />,
      { wrapper: PageUrlNavigation }
    );

    expect(renderedColumnIds()).toEqual(["owner", "relatedSessions"]);
    expect(screen.getByLabelText(RELATED_SESSIONS_RESIZE_HANDLE)).toBeTruthy();
  });

  it("offers no visibility switch for a column that cannot be hidden", async () => {
    render(
      <GenericArtifactListShell
        additionalColumns={[UNHIDEABLE_COLUMN]}
        artifacts={genericArtifacts}
        defaultVisibleColumnIds={["owner", "pinned"]}
        onOpenArtifact={() => undefined}
      />,
      { wrapper: PageUrlNavigation }
    );
    expect(renderedColumnIds()).toEqual(["owner", "pinned"]);

    fireEvent.pointerDown(screen.getByRole("button", { name: "Options" }), {
      button: 0,
      ctrlKey: false,
    });
    expect(
      await screen.findByRole("menuitem", { name: OWNER_MENU_ITEM })
    ).toBeTruthy();
    expect(
      screen.queryByRole("menuitem", { name: PINNED_MENU_ITEM })
    ).toBeNull();
  });

  it("starts a defaultHidden column hidden", () => {
    render(
      <GenericArtifactListShell
        additionalColumns={[DEFAULT_HIDDEN_COLUMN]}
        artifacts={genericArtifacts}
        onOpenArtifact={() => undefined}
      />,
      { wrapper: PageUrlNavigation }
    );

    expect(renderedColumnIds()).not.toContain("startsHidden");
  });
});
