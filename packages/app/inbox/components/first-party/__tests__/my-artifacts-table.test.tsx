// @vitest-environment jsdom
import { ArtifactType } from "@repo/api/src/types/artifact";
import type { MyArtifactRow } from "@repo/api/src/types/notification-api";
import { GRID_ROW_ACTION_ANALYTICS_PROPS } from "@repo/design-system/lib/grid-row-action";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { buttonName } from "../../../../shared/observability/button-click-tracker";
import { INBOX_COPY } from "../../../lib/inbox-copy";
import {
  MY_ARTIFACTS_NAME_COLUMN_DEFAULT_PX,
  MyArtifactsTable,
} from "../my-artifacts-table";

function artifact(over: Partial<MyArtifactRow>): MyArtifactRow {
  return {
    id: "a1",
    projectId: null,
    project: null,
    type: ArtifactType.Branch,
    title: "feat/x",
    status: "OPEN",
    updatedAt: "2026-11-01T00:00:00.000Z",
    ...over,
  };
}

describe("MyArtifactsTable", () => {
  it("shows the type and status as words, each in its own pill", () => {
    render(
      <MyArtifactsTable
        copy={INBOX_COPY}
        onSelect={() => undefined}
        rows={[artifact({ status: "IN_PROGRESS" })]}
        selectedId={null}
      />
    );

    for (const word of ["Branch", "In Progress"]) {
      expect(screen.getByText(word).closest("[data-slot]")).toBeTruthy();
    }
    expect(screen.queryByText("BRANCH")).toBeNull();
    expect(screen.queryByText("IN_PROGRESS")).toBeNull();
  });

  it.each([
    ["Enter", "{Enter}"],
    ["Space", " "],
  ])(
    "opens each row from the keyboard with %s (ISS-14407)",
    async (_key, keys) => {
      const user = userEvent.setup();
      const onSelect = vi.fn();
      const rows = [
        artifact({ id: "a1", title: "feat/x" }),
        artifact({ id: "a2", title: "feat/y" }),
      ];
      render(
        <MyArtifactsTable
          copy={INBOX_COPY}
          onSelect={onSelect}
          rows={rows}
          selectedId={null}
        />
      );
      screen
        .getAllByRole("button", { name: RESIZE_HANDLE_NAME })
        .at(-1)
        ?.focus();

      for (const row of rows) {
        await user.tab();
        expect(document.activeElement?.textContent).toContain(row.title);
        await user.keyboard(keys);
        expect(onSelect).toHaveBeenLastCalledWith(row);
      }
      expect(onSelect).toHaveBeenCalledTimes(rows.length);
    }
  );

  it("opens a clicked row once and records it as the row action", async () => {
    const onSelect = vi.fn();
    const row = artifact({});
    render(
      <MyArtifactsTable
        copy={INBOX_COPY}
        onSelect={onSelect}
        rows={[row]}
        selectedId={null}
      />
    );
    const rowAction = screen.getByRole("row", {
      name: (name) => name.includes(row.title),
    });
    const openControl = screen.getByRole("button", {
      name: (name) => name.includes(row.title),
    });

    await userEvent.click(screen.getByText(row.title));

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(row);
    expect(buttonName(rowAction)).toBe(
      GRID_ROW_ACTION_ANALYTICS_PROPS["data-analytics-label"]
    );
    expect(buttonName(openControl)).toBe(buttonName(rowAction));
  });

  it("gives every column, the name column included, a resize handle", () => {
    render(
      <MyArtifactsTable
        copy={INBOX_COPY}
        onSelect={() => undefined}
        rows={[artifact({})]}
        selectedId={null}
      />
    );

    for (const label of [
      INBOX_COPY.columns.title,
      INBOX_COPY.columns.type,
      INBOX_COPY.columns.project,
      INBOX_COPY.columns.status,
      INBOX_COPY.columns.updated,
    ]) {
      expect(
        screen.getByRole("button", {
          name: new RegExp(`^Resize ${label} column`),
        })
      ).toBeTruthy();
    }
  });

  it("keeps a width the reader sets from the keyboard, on a column and on the name", async () => {
    render(
      <MyArtifactsTable
        copy={INBOX_COPY}
        onSelect={() => undefined}
        rows={[artifact({})]}
        selectedId={null}
      />
    );

    for (const label of [INBOX_COPY.columns.type, INBOX_COPY.columns.title]) {
      const handle = () =>
        screen.getByRole("button", {
          name: new RegExp(`^Resize ${label} column`),
        });
      const before = handle().getAttribute("aria-label");
      handle().focus();
      await userEvent.keyboard("{ArrowRight}");

      expect(handle().getAttribute("aria-label")).not.toBe(before);
    }
  });

  it("starts the name column at a fixed width instead of stretching to fill", () => {
    render(
      <MyArtifactsTable
        copy={INBOX_COPY}
        onSelect={() => undefined}
        rows={[artifact({})]}
        selectedId={null}
      />
    );

    expect(
      screen.getByRole("button", {
        name: `Resize ${INBOX_COPY.columns.title} column, ${MY_ARTIFACTS_NAME_COLUMN_DEFAULT_PX} pixels wide, use arrow keys`,
      })
    ).toBeTruthy();
  });
});

const RESIZE_HANDLE_NAME = /^Resize /;
