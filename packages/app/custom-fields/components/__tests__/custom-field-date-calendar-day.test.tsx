import type { CustomFieldValueDetail } from "@repo/api/src/types/custom-field";
import {
  CustomFieldEntityType,
  CustomFieldType,
} from "@repo/api/src/types/custom-field";
import { restoreTimeZone } from "@repo/app/shared/test-fixtures/tz-utils";
import { customFieldScalarCodec } from "@repo/lib/custom-fields/custom-field-editor";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  makeField,
  makeValue,
} from "../../lib/__tests__/custom-field-details-fixtures";
import { CustomFieldScalarEditor } from "../custom-field-scalar-editor";
import { SharedScalarCustomFieldCell } from "../shared-scalar-custom-field-cell";

const mutateAsync = vi.fn<(variables: unknown) => Promise<unknown>>();

vi.mock("@repo/app/custom-fields/hooks/use-custom-fields", () => ({
  useUpdateCustomFieldValue: () => ({ mutateAsync }),
}));

const CHICAGO = "America/Chicago";
const TOKYO = "Asia/Tokyo";
const STORED_DEC_3 = "2026-12-03T00:00:00.000Z";
const STORED_DEC_10 = "2026-12-10T00:00:00.000Z";
const DEC_3_LABEL = "Dec 3, 2026";
const DEC_10_LABEL = "Dec 10, 2026";
const DEC_10_DAY = "2026-12-10";
const DATE_FIELD = makeField("due", CustomFieldType.Date, {
  entityTypes: [CustomFieldEntityType.Document],
  name: "Due Date",
});
const originalTimeZone = process.env.TZ;

function storedDate(iso: string): CustomFieldValueDetail {
  return makeValue(DATE_FIELD, { dateValue: new Date(iso) });
}

function renderDetailsEditor(value: CustomFieldValueDetail) {
  return render(
    <CustomFieldScalarEditor
      customField={DATE_FIELD}
      entityId="PRD-160"
      entityType={CustomFieldEntityType.Document}
      value={value}
    />
  );
}

async function pickDay(trigger: HTMLElement, day: string) {
  fireEvent.click(trigger);
  fireEvent.click(within(await screen.findByRole("dialog")).getByText(day));
}

beforeEach(() => {
  mutateAsync.mockReset();
  mutateAsync.mockResolvedValue({});
});

afterEach(() => {
  cleanup();
  restoreTimeZone(originalTimeZone);
});

describe("custom-field DATE table cell keeps the calendar day (ISS-15214)", () => {
  for (const timeZone of [CHICAGO, TOKYO]) {
    it(`shows a stored UTC-midnight day as that day and sends the picked day as YYYY-MM-DD in ${timeZone}`, async () => {
      process.env.TZ = timeZone;
      const onValueChange = vi.fn();
      render(
        <SharedScalarCustomFieldCell
          codec={customFieldScalarCodec(CustomFieldType.Date)}
          field={DATE_FIELD}
          itemLabel="PRD-160"
          onValueChange={onValueChange}
          value={storedDate(STORED_DEC_3)}
        />
      );

      const trigger = screen.getByRole("button", {
        name: `Due Date for PRD-160: ${DEC_3_LABEL}`,
      });
      await pickDay(trigger, "10");

      await waitFor(() =>
        expect(onValueChange).toHaveBeenCalledWith(DEC_10_DAY)
      );
    });
  }
});

describe("custom-field DATE details editor keeps the calendar day (ISS-15214)", () => {
  for (const timeZone of [CHICAGO, TOKYO]) {
    it(`shows a stored UTC-midnight day as that day in ${timeZone}`, () => {
      process.env.TZ = timeZone;

      renderDetailsEditor(storedDate(STORED_DEC_10));

      expect(screen.getByText(DEC_10_LABEL)).toBeInTheDocument();
    });

    it(`saves the picked day as UTC midnight in ${timeZone}`, async () => {
      process.env.TZ = timeZone;
      renderDetailsEditor(storedDate(STORED_DEC_3));

      await pickDay(screen.getByText(DEC_3_LABEL), "10");

      await waitFor(() =>
        expect(mutateAsync).toHaveBeenCalledWith({
          fieldId: DATE_FIELD.id,
          value: STORED_DEC_10,
        })
      );
    });
  }
});
