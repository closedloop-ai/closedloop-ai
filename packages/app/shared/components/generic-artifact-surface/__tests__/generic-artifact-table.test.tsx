// @vitest-environment jsdom

import { toast } from "@repo/design-system/components/ui/sonner";
import { GRID_ROW_DRAG_TYPE } from "@repo/design-system/lib/grid-table-v2-group-drop";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { artifactPeople, initialArtifactRows } from "../fixtures";
import { GenericArtifactTableDemo } from "../generic-artifact-table";
import { openRadixMenu } from "../preview/components/__tests__/support/radix-menu";

vi.mock("@repo/design-system/components/ui/sonner", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  toast: { info: vi.fn(), success: vi.fn() },
}));

const TABLE_TEST_TIMEOUT_MS = 30_000;

const issueRow = initialArtifactRows[0]!;
const documentRow = initialArtifactRows[1]!;
const sessionRow = initialArtifactRows[2]!;
const SEARCH_FIELD_TITLE_PATTERN = /Field title/;

function renderTable(
  initialFields: Parameters<
    typeof GenericArtifactTableDemo
  >[0]["initialFields"] = []
) {
  const memory = createMemoryNavigation({ initialPath: "/artifacts" });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <NavigationProvider adapter={memory.adapter}>{children}</NavigationProvider>
  );
  return render(<GenericArtifactTableDemo initialFields={initialFields} />, {
    wrapper,
  });
}

function rowIds(): string[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>("[data-grid-row-id]")
  )
    .map((row) => row.dataset.gridRowId ?? "")
    .filter((id) => id.startsWith("artifact-"));
}

function columnOrder(): string[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>('[role="columnheader"]')
  )
    .map((header) => header.dataset.columnId ?? "")
    .filter((id) => id !== "");
}

function rowElement(rowId: string): HTMLElement {
  const row = document.querySelector<HTMLElement>(
    `[data-grid-row-id="${rowId}"]`
  );
  if (!row) {
    throw new Error(`Expected a rendered row ${rowId}`);
  }
  return row;
}

async function chooseColumnMenuItem(columnLabel: string, itemText: string) {
  openRadixMenu(screen.getByLabelText(`${columnLabel} column options`));
  fireEvent.click(await screen.findByText(itemText));
}

function createDataTransfer() {
  const store = new Map<string, string>();
  return {
    dropEffect: "",
    effectAllowed: "",
    getData: (type: string) => store.get(type) ?? "",
    setData: (type: string, value: string) => {
      store.set(type, value);
    },
    types: [] as string[],
  };
}

function bandElement(label: string): HTMLElement {
  const matches = Array.from(
    document.querySelectorAll<HTMLElement>('[role="rowgroup"]')
  ).filter((band) => band.textContent?.includes(label));
  const innermost = matches.find(
    (band) => !matches.some((other) => other !== band && band.contains(other))
  );
  if (!innermost) {
    throw new Error(`Expected a rowgroup for ${label}`);
  }
  return innermost;
}

function dropRowOnBand(rowId: string, bandLabel: string) {
  const dataTransfer = createDataTransfer();
  fireEvent.dragStart(rowElement(rowId), { dataTransfer });
  dataTransfer.setData(GRID_ROW_DRAG_TYPE, rowId);
  const band = bandElement(bandLabel);
  fireEvent.dragOver(band, { dataTransfer });
  fireEvent.drop(band, { dataTransfer });
}

type ToastData = NonNullable<Parameters<typeof toast.success>[1]>;
type ToastAction = Exclude<NonNullable<ToastData["action"]>, ReactNode>;

function isToastAction(action: ToastData["action"]): action is ToastAction {
  return typeof action === "object" && action !== null && "onClick" in action;
}

function lastToast(kind: "info" | "success") {
  return vi.mocked(toast[kind]).mock.lastCall;
}

function pressLastToastAction(label: string) {
  const action = lastToast("success")?.[1]?.action;
  if (!isToastAction(action)) {
    throw new Error("Expected the last toast to carry an action");
  }
  const { unmount } = render(
    <button onClick={action.onClick} type="button">
      {action.label}
    </button>
  );
  fireEvent.click(screen.getByText(label));
  unmount();
}

beforeEach(() => {
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.info).mockClear();
});

describe("GenericArtifactTableDemo identity cell", () => {
  it(
    "renames an artifact and toasts an Undo that restores the old title",
    async () => {
      renderTable();

      fireEvent.click(
        screen.getByLabelText(`Edit artifact name for ${issueRow.slug}`)
      );
      const input = screen.getByDisplayValue(issueRow.title);
      fireEvent.change(input, { target: { value: "Renamed artifact" } });
      fireEvent.keyDown(input, { key: "Enter" });

      expect(screen.getByText("Renamed artifact")).toBeTruthy();
      expect(lastToast("success")?.[0]).toBe("Artifact name updated");

      pressLastToastAction("Undo");

      await waitFor(() => {
        expect(screen.queryByText("Renamed artifact")).toBeNull();
      });
      expect(screen.getByText(issueRow.title)).toBeTruthy();
    },
    TABLE_TEST_TIMEOUT_MS
  );

  it(
    "toasts the artifact slug when its identity is opened",
    () => {
      renderTable();

      fireEvent.click(screen.getByText(issueRow.title));

      expect(lastToast("info")?.[0]).toBe(`Opened ${issueRow.slug}`);
    },
    TABLE_TEST_TIMEOUT_MS
  );
});

describe("GenericArtifactTableDemo favorites", () => {
  it(
    "starts with artifact-1 favorited and toggles each row independently",
    () => {
      renderTable();
      const removeLabel = `Remove ${issueRow.title} from favorites`;
      const addDocumentLabel = `Add ${documentRow.title} to favorites`;

      fireEvent.click(screen.getByLabelText(removeLabel));
      expect(
        screen.getByLabelText(`Add ${issueRow.title} to favorites`)
      ).toBeTruthy();
      expect(screen.getByLabelText(addDocumentLabel)).toBeTruthy();

      fireEvent.click(screen.getByLabelText(addDocumentLabel));
      expect(
        screen.getByLabelText(`Remove ${documentRow.title} from favorites`)
      ).toBeTruthy();
    },
    TABLE_TEST_TIMEOUT_MS
  );
});

describe("GenericArtifactTableDemo sort, filter, and column order", () => {
  it(
    "sorts through the column menu in both directions",
    async () => {
      renderTable();
      expect(rowIds()).toEqual(["artifact-1", "artifact-2", "artifact-3"]);

      await chooseColumnMenuItem("Owner", "Sort descending");
      expect(rowIds()).toEqual(["artifact-2", "artifact-1", "artifact-3"]);

      await chooseColumnMenuItem("Owner", "Sort ascending");
      expect(rowIds()).toEqual(["artifact-1", "artifact-3", "artifact-2"]);
    },
    TABLE_TEST_TIMEOUT_MS
  );

  it(
    "filters by a column value and restores the rows when it is toggled off",
    async () => {
      renderTable();
      await chooseColumnMenuItem("Owner", "Filter");

      const pascoe = await screen.findByRole("menuitemcheckbox", {
        name: "Pascoe Birchall",
      });
      fireEvent.click(pascoe);
      expect(rowIds()).toEqual(["artifact-2"]);

      fireEvent.click(pascoe);
      expect(rowIds()).toEqual(["artifact-1", "artifact-2", "artifact-3"]);
    },
    TABLE_TEST_TIMEOUT_MS
  );

  it(
    "moves a column one step right through the column menu",
    async () => {
      renderTable();
      const before = columnOrder();
      expect(before.indexOf("owner")).toBeLessThan(before.indexOf("priority"));

      openRadixMenu(screen.getByLabelText("Owner column options"));
      fireEvent.click(await screen.findByText("Move column"));
      fireEvent.click(await screen.findByText("Move right"));

      const after = columnOrder();
      expect(after.indexOf("priority")).toBeLessThan(after.indexOf("owner"));
      expect(after.indexOf("owner")).toBeLessThan(
        after.indexOf("collaborators")
      );
    },
    TABLE_TEST_TIMEOUT_MS
  );
});

describe("GenericArtifactTableDemo grouping", () => {
  it(
    "groups by a column with a toast whose Ungroup action removes the bands",
    async () => {
      renderTable();

      await chooseColumnMenuItem("Owner", "Group");

      expect(lastToast("success")?.[0]).toBe("Grouped by Owner");
      expect(bandElement("Ottilie Eastwick")).toBeTruthy();
      expect(bandElement("Pascoe Birchall")).toBeTruthy();

      pressLastToastAction("Ungroup");

      await waitFor(() => {
        expect(document.querySelector('[role="rowgroup"]')).toBeNull();
      });
    },
    TABLE_TEST_TIMEOUT_MS
  );

  it(
    "reassigns the owner when a row is dropped on another owner band",
    async () => {
      renderTable();
      await chooseColumnMenuItem("Owner", "Group");

      dropRowOnBand(documentRow.id, "Ottilie Eastwick");

      expect(lastToast("success")?.[0]).toBe(
        "Owner updated to Ottilie Eastwick"
      );
      await waitFor(() => {
        expect(
          screen.getAllByLabelText("Edit owner, currently Ottilie Eastwick")
        ).toHaveLength(3);
      });
    },
    TABLE_TEST_TIMEOUT_MS
  );

  it(
    "changes priority when a row is dropped on a priority band",
    async () => {
      renderTable();
      await chooseColumnMenuItem("Priority", "Group");

      dropRowOnBand(sessionRow.id, "HIGH");

      expect(lastToast("success")?.[0]).toBe("Priority updated to HIGH");
      await waitFor(() => {
        expect(
          within(rowElement(sessionRow.id)).getByLabelText(
            "Edit priority, currently High"
          )
        ).toBeTruthy();
      });
    },
    TABLE_TEST_TIMEOUT_MS
  );

  it(
    "moves an editable row to another status band and refuses to drag a read-only one",
    async () => {
      renderTable();
      await chooseColumnMenuItem("Status", "Group");
      expect(rowElement(issueRow.id).getAttribute("draggable")).toBe("true");
      expect(rowElement(sessionRow.id).getAttribute("draggable")).toBe("false");

      dropRowOnBand(issueRow.id, "Done");

      expect(lastToast("success")?.[0]).toBe(`${issueRow.slug} moved to Done`);
      await waitFor(() => {
        expect(
          within(rowElement(issueRow.id)).getByLabelText(
            "Edit status, currently Done"
          )
        ).toBeTruthy();
      });
    },
    TABLE_TEST_TIMEOUT_MS
  );
});

describe("GenericArtifactTableDemo add field", () => {
  it(
    "adds a custom column from the dialog and toasts it",
    async () => {
      renderTable();

      fireEvent.click(screen.getByLabelText("Add field"));
      fireEvent.change(
        await screen.findByRole("textbox", {
          name: SEARCH_FIELD_TITLE_PATTERN,
        }),
        { target: { value: "Confidence" } }
      );
      fireEvent.change(
        (await screen.findAllByPlaceholderText("Type an option name"))[0]!,
        { target: { value: "High" } }
      );
      fireEvent.click(screen.getByRole("button", { name: "Create field" }));

      expect(lastToast("success")?.[0]).toBe("Confidence field added");
      await waitFor(() => {
        expect(columnOrder()).toContain("confidence");
      });
      expect(columnOrder().at(-1)).toBe("confidence");
    },
    TABLE_TEST_TIMEOUT_MS
  );
});

describe("GenericArtifactTableDemo selection and bulk actions", () => {
  function selectFirstRow() {
    fireEvent.click(screen.getByText(issueRow.updated));
  }

  it(
    "shows the bulk bar for a selected row and favorites it",
    () => {
      renderTable();
      expect(screen.queryByText("Clear selection")).toBeNull();

      selectFirstRow();
      fireEvent.click(screen.getByLabelText("Favorite 1 artifact selected"));

      expect(lastToast("success")?.[0]).toBe("1 favorited");
    },
    TABLE_TEST_TIMEOUT_MS
  );

  it(
    "assigns an owner to every selected row",
    async () => {
      renderTable();
      selectFirstRow();

      openRadixMenu(
        screen.getByLabelText("Assign owner of 1 artifact selected")
      );
      fireEvent.click(await screen.findByText(artifactPeople[2]!.name));

      expect(lastToast("success")?.[0]).toBe(
        `Owner updated to ${artifactPeople[2]!.name}`
      );
      await waitFor(() => {
        expect(
          within(rowElement(issueRow.id)).getByLabelText(
            `Edit owner, currently ${artifactPeople[2]!.name}`
          )
        ).toBeTruthy();
      });
    },
    TABLE_TEST_TIMEOUT_MS
  );

  it(
    "clears the selection and removes the bulk bar",
    async () => {
      renderTable();
      selectFirstRow();
      expect(rowElement(issueRow.id).getAttribute("aria-selected")).toBe(
        "true"
      );

      fireEvent.click(screen.getByLabelText("Clear selection"));

      await waitFor(() => {
        expect(screen.queryByLabelText("Clear selection")).toBeNull();
      });
      expect(rowElement(issueRow.id).getAttribute("aria-selected")).toBe(
        "false"
      );
    },
    TABLE_TEST_TIMEOUT_MS
  );
});
