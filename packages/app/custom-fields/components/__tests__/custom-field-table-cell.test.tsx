import type {
  CustomFieldValueDetail,
  CustomFieldWithOptions,
} from "@repo/api/src/types/custom-field";
import {
  CustomFieldEntityType,
  CustomFieldType,
  NumberFormat,
} from "@repo/api/src/types/custom-field";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CustomFieldTableCell } from "../custom-field-table-cell";

describe("CustomFieldTableCell DATE guards (ISS-8884)", () => {
  const EXTENDED_YEAR_STRING = "+010000-01-01T00:00:00.000Z";
  const INVALID_DATE = new Date("2026-99-99T00:00:00.000Z");

  const poisonValues = [
    ["an extended-year string", EXTENDED_YEAR_STRING, EXTENDED_YEAR_STRING],
    ["an Invalid Date", INVALID_DATE, ""],
  ] as const;

  it.each(poisonValues)(
    "renders the read-only cell for %s instead of throwing",
    (_label, dateValue) => {
      render(
        <CustomFieldTableCell
          field={DATE_FIELD}
          itemLabel="Session one"
          ownerEntityId="session-1"
          value={dateValue_(dateValue)}
        />
      );

      expect(screen.getByText("Jan 1, 10000")).toBeVisible();
    }
  );

  it("refuses a numeric wire value instead of committing a fabricated date", async () => {
    const onValueChange = vi.fn();
    render(
      <CustomFieldTableCell
        field={DATE_FIELD}
        itemLabel="Session one"
        onValueChange={onValueChange}
        ownerEntityId="session-1"
        value={dateValue_(0)}
      />
    );

    await userEvent.click(
      screen.getByRole("button", { name: "Edit Due for Session one" })
    );
    const input = screen.getByLabelText("Edit Due for Session one");

    expect(input).toHaveValue("");
    fireEvent.blur(input);

    expect(screen.getByRole("alert")).toHaveTextContent("Enter a valid date");
    expect(onValueChange).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "2026-09-01" } });
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onValueChange).toHaveBeenCalledExactlyOnceWith(null);
  });

  it("renders a real Date with the same ISO title as before", () => {
    const stored = new Date("2026-08-07T00:00:00.000Z");
    render(
      <CustomFieldTableCell
        field={DATE_FIELD}
        itemLabel="Session one"
        ownerEntityId="session-1"
        value={{
          ...dateValue_(stored),
          displayValue: "Aug 7, 2026",
        }}
      />
    );

    expect(screen.getByText("Aug 7, 2026")).toHaveAttribute(
      "title",
      "2026-08-07T00:00:00.000Z"
    );
  });
});

const NUMBER_FIELD: CustomFieldWithOptions = {
  createdAt: new Date("2026-08-25T12:00:00.000Z"),
  createdById: "user-1",
  currencyCode: null,
  customLabel: null,
  customLabelPosition: null,
  description: null,
  entityTypes: [CustomFieldEntityType.Session],
  enumOptions: [],
  fieldType: CustomFieldType.Number,
  id: "revision-count",
  isGlobalToOrg: false,
  isSearchable: false,
  isSortable: true,
  name: "Revision count",
  numberFormat: NumberFormat.None,
  organizationId: "org-1",
  precision: 0,
  referenceTargetSources: [],
  showInTable: true,
  updatedAt: new Date("2026-08-25T12:00:00.000Z"),
};

const DATE_FIELD: CustomFieldWithOptions = {
  ...NUMBER_FIELD,
  fieldType: CustomFieldType.Date,
  id: "due",
  name: "Due",
  numberFormat: null,
  precision: null,
};

function dateValue_(dateValue: Date | string | number): CustomFieldValueDetail {
  return {
    customFieldId: DATE_FIELD.id,
    dateValue: dateValue as unknown as Date,
    displayValue: "Jan 1, 10000",
    entityId: "session-1",
    enumValue: null,
    fieldType: CustomFieldType.Date,
    id: "value-date",
    multiEnumValues: [],
    name: DATE_FIELD.name,
    numberValue: null,
    peopleValues: [],
    referenceValues: [],
    showInTable: true,
    textValue: null,
  };
}
