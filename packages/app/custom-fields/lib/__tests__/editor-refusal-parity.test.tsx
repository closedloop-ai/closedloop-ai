import type {
  CustomFieldValueDetail,
  CustomFieldWithOptions,
} from "@repo/api/src/types/custom-field";
import {
  CustomFieldEntityType,
  CustomFieldType,
  NumberFormat,
} from "@repo/api/src/types/custom-field";
import { InlineCustomFieldCell } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-custom-field-cell";
import { INLINE_SCALAR_NUMBER_INVALID_MESSAGE } from "@repo/app/shared/lib/inline-scalar-invalid-message";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { CustomFieldTableCell } from "../../components/custom-field-table-cell";

afterEach(cleanup);

type ValidationRefusal = {
  describedText: string;
  draft: string;
  hasAlert: boolean;
  invalid: boolean;
  retainsFocus: boolean;
};

function refuseThroughChampion(): ValidationRefusal {
  render(
    <InlineCustomFieldCell
      ariaLabel="Edit Estimate"
      initialValue="7"
      type="number"
    />
  );
  const field = screen.getByRole<HTMLInputElement>("spinbutton", {
    name: "Edit Estimate",
  });
  field.focus();
  Object.defineProperty(field, "validity", {
    configurable: true,
    value: { badInput: true },
  });
  fireEvent.input(field);
  return readValidationRefusal(field);
}

async function refuseThroughGridCell(): Promise<ValidationRefusal> {
  render(
    <CustomFieldTableCell
      field={NUMBER_FIELD}
      itemLabel="Session one"
      onValueChange={() => undefined}
      ownerEntityId="session-1"
      value={NUMBER_VALUE}
    />
  );
  const input = screen.getByRole<HTMLInputElement>("textbox", {
    name: "Estimate for Session one",
  });
  await userEvent.clear(input);
  await userEvent.type(input, "12e");
  fireEvent.keyDown(input, { key: "Enter" });
  return readValidationRefusal(input);
}

describe("an unparseable number, refused by two different editors", () => {
  it("PRD-722 DT-015 DT-033 keeps both validation drafts active with an adjacent live alert", async () => {
    const fromGridCell = await refuseThroughGridCell();
    cleanup();
    const fromChampion = refuseThroughChampion();

    expect(fromChampion.describedText).toBe(fromGridCell.describedText);
    expect(fromGridCell).toEqual({
      describedText: INLINE_SCALAR_NUMBER_INVALID_MESSAGE,
      draft: "12e",
      hasAlert: true,
      invalid: true,
      retainsFocus: true,
    });
    expect(fromChampion).toEqual({
      describedText: INLINE_SCALAR_NUMBER_INVALID_MESSAGE,
      draft: "7",
      hasAlert: true,
      invalid: true,
      retainsFocus: true,
    });
  });

  it("is refused in the words the canonical map holds", async () => {
    const fromGridCell = await refuseThroughGridCell();

    expect(fromGridCell.describedText).toBe(
      INLINE_SCALAR_NUMBER_INVALID_MESSAGE
    );
  });

  it("says what the grid cell already shipped", () => {
    expect(INLINE_SCALAR_NUMBER_INVALID_MESSAGE).toBe("Enter a valid number");
  });
});

function readValidationRefusal(input: HTMLInputElement): ValidationRefusal {
  const describedBy = input.getAttribute("aria-describedby");
  return {
    describedText:
      (describedBy && document.getElementById(describedBy)?.textContent) || "",
    draft: input.value,
    hasAlert: screen.queryByRole("alert") !== null,
    invalid: input.getAttribute("aria-invalid") === "true",
    retainsFocus: document.activeElement === input,
  };
}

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
  id: "estimate",
  isGlobalToOrg: false,
  isSearchable: false,
  isSortable: true,
  name: "Estimate",
  numberFormat: NumberFormat.None,
  organizationId: "org-1",
  precision: 0,
  referenceTargetSources: [],
  showInTable: true,
  updatedAt: new Date("2026-08-25T12:00:00.000Z"),
};

const NUMBER_VALUE: CustomFieldValueDetail = {
  customFieldId: NUMBER_FIELD.id,
  dateValue: null,
  displayValue: "12",
  entityId: "session-1",
  enumValue: null,
  fieldType: CustomFieldType.Number,
  id: "value-1",
  multiEnumValues: [],
  name: NUMBER_FIELD.name,
  numberValue: 12,
  peopleValues: [],
  referenceValues: [],
  showInTable: true,
  textValue: null,
};
