import type {
  CreateCustomFieldInput,
  CustomFieldValueDetail,
  CustomFieldWithOptions,
} from "@repo/api/src/types/custom-field";
import {
  CustomFieldEntityType,
  CustomFieldType,
  ReferenceTargetSource,
} from "@repo/api/src/types/custom-field";
import { CustomFieldOptionColor } from "@repo/app/custom-fields/lib/option-colors";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import { NAVIGABLE_CHROME_CELL_CLASS } from "@repo/design-system/lib/grid-table-v2-chrome-rows";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AddFieldHeaderButton } from "../../../shared/components/add-field-header-button";
import {
  ListAddFieldDialog,
  ListCustomFieldCell,
} from "../list-custom-field-controls";

afterEach(cleanup);

const FIELD_TITLE_PATTERN = /Field title/;
const ENTITY_ID = "entity-1";
const CREATED = field(CustomFieldType.Text, "Created");

function field(
  fieldType: CustomFieldType,
  name: string
): CustomFieldWithOptions {
  return {
    createdAt: new Date("2026-08-25T12:00:00.000Z"),
    createdById: "user-1",
    currencyCode: null,
    customLabel: null,
    customLabelPosition: null,
    description: null,
    entityTypes: [CustomFieldEntityType.Session],
    enumOptions: [],
    fieldType,
    id: `field-${name}`,
    isGlobalToOrg: false,
    isSearchable: false,
    isSortable: true,
    name,
    numberFormat: null,
    organizationId: "org-1",
    precision: null,
    referenceTargetSources: [ReferenceTargetSource.Session],
    showInTable: true,
    updatedAt: new Date("2026-08-25T12:00:00.000Z"),
  };
}

function stored(
  target: CustomFieldWithOptions,
  textValue: string
): CustomFieldValueDetail {
  return {
    customFieldId: target.id,
    dateValue: null,
    displayValue: textValue,
    entityId: ENTITY_ID,
    enumValue: null,
    fieldType: target.fieldType,
    id: `value-${target.id}`,
    multiEnumValues: [],
    name: target.name,
    numberValue: null,
    peopleValues: [],
    referenceValues: [],
    showInTable: true,
    textValue,
  };
}

function withFlags(node: ReactElement, flags: string[] = []) {
  return render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({ enabledFlags: flags })}
    >
      <TooltipProvider>{node}</TooltipProvider>
    </FeatureFlagAdapterProvider>
  );
}

function createSingleSelectField() {
  fireEvent.change(screen.getByRole("textbox", { name: FIELD_TITLE_PATTERN }), {
    target: { value: "Stage" },
  });
  fireEvent.change(screen.getAllByPlaceholderText("Type an option name")[0], {
    target: { value: "Ready" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create field" }));
}

describe("ListAddFieldDialog", () => {
  it("renders nothing without a create handler", () => {
    withFlags(
      <ListAddFieldDialog
        controller={{ availableFields: [] }}
        entityType={CustomFieldEntityType.Session}
        onOpenChange={vi.fn()}
        open
      />
    );
    expect(screen.queryByRole("heading", { name: "Add field" })).toBeNull();
    cleanup();
    withFlags(
      <ListAddFieldDialog
        entityType={CustomFieldEntityType.Session}
        onOpenChange={vi.fn()}
        open
      />
    );
    expect(screen.queryByRole("heading", { name: "Add field" })).toBeNull();
  });

  it("creates for the list's entity type with the canonical colour id", async () => {
    const onCreateField = vi.fn((_input: CreateCustomFieldInput) =>
      Promise.resolve(CREATED)
    );
    withFlags(
      <ListAddFieldDialog
        controller={{ onCreateField }}
        entityType={CustomFieldEntityType.Branch}
        onOpenChange={vi.fn()}
        open
      />
    );
    createSingleSelectField();
    await waitFor(() => expect(onCreateField).toHaveBeenCalledTimes(1));
    const input = onCreateField.mock.calls[0]?.[0];
    expect(input?.entityTypes).toEqual([CustomFieldEntityType.Branch]);
    expect(input?.enumOptions).toEqual([
      { color: CustomFieldOptionColor.Green, name: "Ready", sortOrder: 0 },
    ]);
  });

  it("leaves a field without options untouched", async () => {
    const onCreateField = vi.fn((_input: CreateCustomFieldInput) =>
      Promise.resolve(CREATED)
    );
    withFlags(
      <ListAddFieldDialog
        controller={{ onCreateField }}
        entityType={CustomFieldEntityType.Session}
        onOpenChange={vi.fn()}
        open
      />
    );
    fireEvent.change(
      screen.getByRole("textbox", { name: FIELD_TITLE_PATTERN }),
      { target: { value: "Notes" } }
    );
    fireEvent.click(screen.getByRole("combobox", { name: "Field type" }));
    fireEvent.click(await screen.findByRole("option", { name: "Text" }));
    fireEvent.click(screen.getByRole("button", { name: "Create field" }));
    await waitFor(() => expect(onCreateField).toHaveBeenCalledTimes(1));
    const input = onCreateField.mock.calls[0]?.[0];
    expect(input?.fieldType).toBe(CustomFieldType.Text);
    expect(input?.enumOptions).toBeUndefined();
  });

  it("lists existing fields and adds one through the controller", async () => {
    const onAddExistingField = vi.fn(() => Promise.resolve());
    withFlags(
      <ListAddFieldDialog
        controller={{
          availableFields: [field(CustomFieldType.Text, "Owner notes")],
          onAddExistingField,
          onCreateField: vi.fn(() => Promise.resolve(CREATED)),
        }}
        entityType={CustomFieldEntityType.Session}
        onOpenChange={vi.fn()}
        open
      />
    );
    fireEvent.click(screen.getByText("Owner notes"));
    await waitFor(() =>
      expect(onAddExistingField).toHaveBeenCalledWith("field-Owner notes")
    );
  });

  it("offers no existing-field picker without an add-existing handler", () => {
    withFlags(
      <ListAddFieldDialog
        controller={{
          availableFields: [field(CustomFieldType.Text, "Owner notes")],
          onCreateField: vi.fn(() => Promise.resolve(CREATED)),
        }}
        entityType={CustomFieldEntityType.Session}
        onOpenChange={vi.fn()}
        open
      />
    );
    expect(
      screen.queryByRole("combobox", { name: "Search fields" })
    ).toBeNull();
    expect(
      screen.getByRole("textbox", { name: FIELD_TITLE_PATTERN })
    ).toBeTruthy();
  });
});

describe("AddFieldHeaderButton", () => {
  it("joins the roving walk and wears the shared ring when wired", () => {
    const onClick = vi.fn();
    withFlags(
      <AddFieldHeaderButton
        columnIndex={4}
        navigationProps={{
          "data-grid-cell": "",
          onFocus: vi.fn(),
          onKeyDown: vi.fn(),
          tabIndex: 0,
        }}
        onClick={onClick}
      />
    );
    const header = screen.getByRole("columnheader");
    expect(header).toHaveAttribute("aria-colindex", "4");
    expect(header).toHaveAttribute("tabindex", "0");
    for (const name of NAVIGABLE_CHROME_CELL_CLASS.split(" ")) {
      expect(header).toHaveClass(name);
    }
    fireEvent.click(screen.getByRole("button", { name: "Add field" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("falls back to an untabbable header without the ring when unwired", () => {
    withFlags(<AddFieldHeaderButton columnIndex={4} onClick={vi.fn()} />);
    const header = screen.getByRole("columnheader");
    expect(header).toHaveAttribute("tabindex", "-1");
    expect(header).toHaveAttribute("aria-colindex", "4");
    expect(header.className).toBe("");
  });
});

describe("ListCustomFieldCell", () => {
  const notes = field(CustomFieldType.Text, "Notes");

  it("shows this row's value for this field and writes through the controller with the row and field", async () => {
    const onValueChange = vi.fn(() => Promise.resolve());
    const other = field(CustomFieldType.Text, "Other");
    withFlags(
      <ListCustomFieldCell
        controller={{
          onValueChange,
          valuesByEntityId: new Map([
            [ENTITY_ID, [stored(other, "wrong"), stored(notes, "kept")]],
            ["entity-2", [stored(notes, "other row")]],
          ]),
        }}
        entityId={ENTITY_ID}
        field={notes}
        itemLabel="Row one"
      />
    );
    // The champion scalar cell holds the value in its own named textbox.
    const input = screen.getByRole("textbox", { name: "Notes for Row one" });
    expect(input).toHaveValue("kept");
    expect(screen.queryByDisplayValue("wrong")).toBeNull();
    expect(screen.queryByDisplayValue("other row")).toBeNull();
    fireEvent.change(input, { target: { value: "new" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() =>
      expect(onValueChange).toHaveBeenCalledWith(ENTITY_ID, notes, "new")
    );
  });

  it("is read-only without a write handler", () => {
    withFlags(
      <ListCustomFieldCell
        controller={{ valuesByEntityId: new Map() }}
        entityId={ENTITY_ID}
        field={notes}
        itemLabel="Row one"
      />
    );
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("searches reference targets for this field and row", async () => {
    const related = field(CustomFieldType.Reference, "Related");
    const searchReferenceTargets = vi.fn(() =>
      Promise.resolve({ hasMore: false, targets: [] })
    );
    withFlags(
      <ListCustomFieldCell
        controller={{
          onValueChange: vi.fn(),
          searchReferenceTargets,
          valuesByEntityId: new Map(),
        }}
        entityId={ENTITY_ID}
        field={related}
        itemLabel="Row one"
      />
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Set Related for Row one" })
    );
    await waitFor(() =>
      expect(searchReferenceTargets).toHaveBeenCalledWith(
        related,
        ENTITY_ID,
        ""
      )
    );
  });
});
