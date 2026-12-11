import { ArtifactType } from "@repo/api/src/types/artifact";
import type {
  CustomFieldEnumOption,
  CustomFieldReferenceTarget,
  CustomFieldValueDetail,
  CustomFieldWithOptions,
} from "@repo/api/src/types/custom-field";
import {
  CustomFieldEntityType,
  CustomFieldType,
} from "@repo/api/src/types/custom-field";
import type { BasicUser } from "@repo/api/src/types/user";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CustomFieldTableCell } from "../custom-field-table-cell";

const ITEM_LABEL = "Row one";
const OWNER_ID = "entity-1";
const PEOPLE_SUMMARY_RE = /People: Ada Lovelace, Grace Hopper/;
const EXTENDED_YEAR_ISO = "+010000-01-01T00:00:00.000Z";
const EDIT_PREFIX_RE = /^Edit /;
const EMPTY_VALUE_SELECTOR = '[data-slot="grid-empty-value"]';

const ADA: BasicUser = {
  id: "user-ada",
  email: "ada@example.com",
  firstName: "Ada",
  lastName: "Lovelace",
  avatarUrl: "https://example.com/ada.png",
};

const GRACE: BasicUser = {
  id: "user-grace",
  email: "grace@example.com",
  firstName: "Grace",
  lastName: "Hopper",
  avatarUrl: null,
};

const BASE_FIELD: CustomFieldWithOptions = {
  createdAt: new Date("2026-08-25T12:00:00.000Z"),
  createdById: "user-1",
  currencyCode: null,
  customLabel: null,
  customLabelPosition: null,
  description: null,
  entityTypes: [CustomFieldEntityType.Session],
  enumOptions: [],
  fieldType: CustomFieldType.Text,
  id: "field-1",
  isGlobalToOrg: false,
  isSearchable: false,
  isSortable: false,
  name: "Notes",
  numberFormat: null,
  organizationId: "org-1",
  precision: null,
  referenceTargetSources: [],
  showInTable: true,
  updatedAt: new Date("2026-08-25T12:00:00.000Z"),
};

const BASE_VALUE: CustomFieldValueDetail = {
  customFieldId: BASE_FIELD.id,
  dateValue: null,
  displayValue: null,
  entityId: OWNER_ID,
  enumValue: null,
  fieldType: CustomFieldType.Text,
  id: "value-1",
  multiEnumValues: [],
  name: BASE_FIELD.name,
  numberValue: null,
  peopleValues: [],
  referenceValues: [],
  showInTable: true,
  textValue: null,
};

const OPT_LOW: CustomFieldEnumOption = {
  id: "opt-low",
  customFieldId: BASE_FIELD.id,
  name: "Low",
  color: "none",
  enabled: true,
  sortOrder: 0,
};

const OPT_HIGH: CustomFieldEnumOption = {
  id: "opt-high",
  customFieldId: BASE_FIELD.id,
  name: "High",
  color: "none",
  enabled: true,
  sortOrder: 1,
};

const UNSLUGGED_TARGET: CustomFieldReferenceTarget = {
  artifactType: ArtifactType.Session,
  id: "target-1",
  name: "Unslugged session",
  slug: null,
  status: "active",
  subtype: null,
};

describe("CustomFieldTableCell read-only rendering", () => {
  it("renders stored text", () => {
    render(
      cell(field(CustomFieldType.Text), {
        ...BASE_VALUE,
        textValue: "Hello",
      })
    );

    expect(screen.getByText("Hello")).toBeTruthy();
  });

  it("names every stored person, with or without an avatar", () => {
    render(
      cell(field(CustomFieldType.People), {
        ...BASE_VALUE,
        fieldType: CustomFieldType.People,
        peopleValues: [ADA, GRACE],
      })
    );

    expect(screen.getByText(PEOPLE_SUMMARY_RE)).toBeTruthy();
  });

  it("labels a reference by its name when it has no slug", () => {
    render(
      cell(field(CustomFieldType.Reference), {
        ...BASE_VALUE,
        fieldType: CustomFieldType.Reference,
        referenceValues: [UNSLUGGED_TARGET],
      })
    );

    expect(screen.getAllByText(UNSLUGGED_TARGET.name).length).toBeGreaterThan(
      0
    );

    expect(screen.queryByRole("button", { name: EDIT_PREFIX_RE })).toBeNull();
  });

  it.each([
    CustomFieldType.MultiEnum,
    CustomFieldType.People,
    CustomFieldType.Reference,
    CustomFieldType.ReferenceMulti,
  ])(
    "renders the empty dash for a %s field whose value has not loaded",
    (fieldType) => {
      const { container } = render(cell(field(fieldType)));

      expect(container.querySelector(EMPTY_VALUE_SELECTOR)).not.toBeNull();
    }
  );
});

describe("CustomFieldTableCell scalar text and date commits", () => {
  it("refuses a calendar-shaped date whose year is outside the allowed range", async () => {
    const onValueChange = vi.fn();

    const poison: CustomFieldValueDetail = {
      ...BASE_VALUE,
      fieldType: CustomFieldType.Date,
      dateValue: new Date(EXTENDED_YEAR_ISO),
    };
    render(cell(field(CustomFieldType.Date, "Due"), poison, { onValueChange }));

    await userEvent.click(
      screen.getByRole("button", { name: `Edit Due for ${ITEM_LABEL}` })
    );
    const input = screen.getByRole("textbox", {
      name: `Edit Due for ${ITEM_LABEL}`,
    });
    fireEvent.change(input, { target: { value: "0000-01-01" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onValueChange).not.toHaveBeenCalled();
    expect(input).toHaveAccessibleDescription("Enter a valid date");
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a valid date");
  });
});

describe("CustomFieldTableCell read-only choices", () => {
  it("renders the empty dash for a single-select value with no option", () => {
    const { container } = render(
      cell(field(CustomFieldType.Enum), {
        ...BASE_VALUE,
        fieldType: CustomFieldType.Enum,
      })
    );

    expect(container.querySelector(EMPTY_VALUE_SELECTOR)).not.toBeNull();
  });

  it("labels each multi-select choice by its option name", () => {
    const { container } = render(
      cell(field(CustomFieldType.MultiEnum), {
        ...BASE_VALUE,
        fieldType: CustomFieldType.MultiEnum,
        multiEnumValues: [OPT_LOW, OPT_HIGH],
      })
    );

    expect(screen.getAllByText("Low").length).toBeGreaterThan(0);
    expect(screen.getAllByText("High").length).toBeGreaterThan(0);
    expect(container.querySelector(EMPTY_VALUE_SELECTOR)).toBeNull();
  });
});

describe("CustomFieldTableCell scalar drafts", () => {
  it.each([
    ["a non-calendar shape the Date parser accepts", "12/31/2020"],
    ["a calendar date with a leading prefix", "a 2020-01-01"],
    ["a calendar date with a trailing time", "2020-01-01T00:00"],
  ])("refuses %s", async (_label, typed) => {
    const onValueChange = vi.fn();
    render(
      cell(
        field(CustomFieldType.Date, "Due"),
        {
          ...BASE_VALUE,
          fieldType: CustomFieldType.Date,
          dateValue: new Date(EXTENDED_YEAR_ISO),
        },
        { onValueChange }
      )
    );

    await userEvent.click(editButton("Due"));
    fireEvent.change(editInput("Due"), { target: { value: typed } });
    fireEvent.keyDown(editInput("Due"), { key: "Enter" });

    expect(onValueChange).not.toHaveBeenCalled();
    expect(editInput("Due")).toHaveAccessibleDescription("Enter a valid date");
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a valid date");
  });
});

function field(
  fieldType: CustomFieldType,
  name: string = BASE_FIELD.name
): CustomFieldWithOptions {
  return { ...BASE_FIELD, fieldType, name };
}

function cell(
  fieldDef: CustomFieldWithOptions,
  value?: CustomFieldValueDetail,
  extra: {
    onValueChange?: (value: string | number | string[] | null) => void;
    peopleOptions?: readonly BasicUser[];
  } = {}
) {
  return (
    <CustomFieldTableCell
      field={fieldDef}
      itemLabel={ITEM_LABEL}
      onValueChange={extra.onValueChange}
      ownerEntityId={OWNER_ID}
      peopleOptions={extra.peopleOptions}
      value={value}
    />
  );
}

function editButton(fieldName: string): HTMLElement {
  return screen.getByRole("button", {
    name: `Edit ${fieldName} for ${ITEM_LABEL}`,
  });
}

function editInput(fieldName: string): HTMLElement {
  return screen.getByRole("textbox", {
    name: `Edit ${fieldName} for ${ITEM_LABEL}`,
  });
}
