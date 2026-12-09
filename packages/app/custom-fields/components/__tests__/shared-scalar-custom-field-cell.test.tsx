import type {
  CustomFieldValueDetail,
  CustomFieldWithOptions,
} from "@repo/api/src/types/custom-field";
import {
  CustomFieldEntityType,
  CustomFieldType,
  NumberFormat,
  ReferenceTargetSource,
} from "@repo/api/src/types/custom-field";
import {
  type CustomFieldValueCodec,
  CustomFieldValueParseOutcome,
  customFieldScalarCodec,
} from "@repo/lib/custom-fields/custom-field-editor";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SharedScalarCustomFieldCell,
  sharedScalarCellCanEdit,
} from "../shared-scalar-custom-field-cell";

afterEach(cleanup);

const EXTENDED_YEAR_ISO = "+010000-01-01T00:00:00.000Z";

function field(
  fieldType: CustomFieldType,
  overrides: Partial<CustomFieldWithOptions> = {}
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
    id: `field-${fieldType}`,
    isGlobalToOrg: false,
    isSearchable: false,
    isSortable: true,
    name: "Value",
    numberFormat: null,
    organizationId: "org-1",
    precision: null,
    referenceTargetSources: [ReferenceTargetSource.Session],
    showInTable: true,
    updatedAt: new Date("2026-08-25T12:00:00.000Z"),
    ...overrides,
  };
}

function stored(
  target: CustomFieldWithOptions,
  overrides: Partial<CustomFieldValueDetail>
): CustomFieldValueDetail {
  return {
    customFieldId: target.id,
    dateValue: null,
    displayValue: null,
    entityId: "entity-1",
    enumValue: null,
    fieldType: target.fieldType,
    id: `value-${target.id}`,
    multiEnumValues: [],
    name: target.name,
    numberValue: null,
    peopleValues: [],
    referenceValues: [],
    showInTable: true,
    textValue: null,
    ...overrides,
  };
}

function numericWireDate(target: CustomFieldWithOptions) {
  const value = stored(target, {});
  Reflect.set(value, "dateValue", 0);
  return value;
}

describe("sharedScalarCellCanEdit", () => {
  const dateCodec = customFieldScalarCodec(CustomFieldType.Date);
  const date = field(CustomFieldType.Date);

  it("refuses only a poison date whose draft is empty", () => {
    expect(
      sharedScalarCellCanEdit(date, dateCodec, numericWireDate(date))
    ).toBe(false);
  });

  it.each([
    { name: "no value", value: undefined },
    {
      name: "a healthy date",
      value: stored(date, { dateValue: new Date("2026-08-07T12:00:00.000Z") }),
    },
  ])("allows $name", ({ value }) => {
    expect(sharedScalarCellCanEdit(date, dateCodec, value)).toBe(true);
  });

  it("allows a poison date that still has readable text", () => {
    const value = stored(date, {});
    Reflect.set(value, "dateValue", EXTENDED_YEAR_ISO);
    expect(sharedScalarCellCanEdit(date, dateCodec, value)).toBe(true);
  });

  it("allows a non-date field even when its draft is empty", () => {
    const text = field(CustomFieldType.Text);
    const value = numericWireDate(text);
    expect(
      sharedScalarCellCanEdit(
        text,
        customFieldScalarCodec(CustomFieldType.Text),
        value
      )
    ).toBe(true);
  });
});

describe("SharedScalarCustomFieldCell", () => {
  it("labels the cell with the field and row, and clears a text value with null", async () => {
    const text = field(CustomFieldType.Text, { name: "Notes" });
    const onValueChange = vi.fn();
    render(
      <SharedScalarCustomFieldCell
        codec={customFieldScalarCodec(CustomFieldType.Text)}
        field={text}
        itemLabel="Row one"
        onValueChange={onValueChange}
        value={stored(text, { textValue: "kept" })}
      />
    );
    const input = screen.getByRole("textbox", { name: "Notes for Row one" });
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(onValueChange).toHaveBeenCalledWith(null));
  });

  it("rests a number with no display text on its draft", () => {
    const number = field(CustomFieldType.Number);
    render(
      <SharedScalarCustomFieldCell
        codec={customFieldScalarCodec(CustomFieldType.Number)}
        field={number}
        itemLabel="Row one"
        onValueChange={vi.fn()}
        value={stored(number, { displayValue: null, numberValue: 7 })}
      />
    );
    const input = screen.getByRole("textbox", { name: "Value for Row one" });
    expect(input).toHaveValue("7");
    expect(input).not.toHaveAccessibleDescription();
  });

  it("does not rest a duration on its display text", () => {
    const duration = field(CustomFieldType.Number, {
      numberFormat: NumberFormat.Duration,
    });
    const codec: CustomFieldValueCodec = {
      parse: () => ({
        outcome: CustomFieldValueParseOutcome.Value,
        value: 3_600_000,
      }),
      toDraft: () => "1h",
    };
    render(
      <SharedScalarCustomFieldCell
        codec={codec}
        field={duration}
        itemLabel="Row one"
        onValueChange={vi.fn()}
        value={stored(duration, {
          displayValue: "1h 0m",
          numberValue: 3_600_000,
        })}
      />
    );
    const input = screen.getByRole("textbox", { name: "Value for Row one" });
    expect(input).toHaveValue("1h");
    expect(screen.queryByText("1h 0m")).toBeNull();
    expect(input).not.toHaveAccessibleDescription();
  });

  it("commits a numerically different draft and stops resting on the stale display text", async () => {
    const number = field(CustomFieldType.Number, {
      numberFormat: NumberFormat.Currency,
    });
    const onValueChange = vi.fn(() => Promise.resolve());
    render(
      <SharedScalarCustomFieldCell
        codec={customFieldScalarCodec(CustomFieldType.Number)}
        field={number}
        itemLabel="Row one"
        onValueChange={onValueChange}
        value={stored(number, { displayValue: "$5.00", numberValue: 5 })}
      />
    );
    const input = screen.getByRole("textbox", { name: "Value for Row one" });
    expect(input).toHaveAccessibleDescription("$5.00");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "6" } });
    await act(async () => {
      fireEvent.blur(input);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(onValueChange).toHaveBeenCalledWith(6);
    expect(screen.queryByText("$5.00")).toBeNull();
  });

  it("treats a numerically equal spelling of a formatted number as unchanged", async () => {
    const number = field(CustomFieldType.Number, {
      numberFormat: NumberFormat.Currency,
    });
    const onValueChange = vi.fn(() => Promise.resolve());
    render(
      <SharedScalarCustomFieldCell
        codec={customFieldScalarCodec(CustomFieldType.Number)}
        field={number}
        itemLabel="Row one"
        onValueChange={onValueChange}
        value={stored(number, { displayValue: "$5.00", numberValue: 5 })}
      />
    );
    const input = screen.getByRole("textbox", { name: "Value for Row one" });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "5.00" } });
    await act(async () => {
      fireEvent.blur(input);
      await Promise.resolve();
    });
    expect(screen.getByText("$5.00")).toBeTruthy();
    expect(input).toHaveAccessibleDescription("$5.00");
  });
});
