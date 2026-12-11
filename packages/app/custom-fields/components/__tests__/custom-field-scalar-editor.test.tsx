import type {
  CustomFieldValueDetail,
  CustomFieldWithOptions,
} from "@repo/api/src/types/custom-field";
import {
  CustomFieldEntityType,
  CustomFieldType,
  LabelPosition,
  NumberFormat,
} from "@repo/api/src/types/custom-field";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { CUSTOM_FIELD_DURATION_FORMAT_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/custom-field-feature-flags";
import { INLINE_SCALAR_NUMBER_INVALID_MESSAGE } from "@repo/app/shared/lib/inline-scalar-invalid-message";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FeatureFlagAdapterProvider } from "../../../shared/feature-flags/provider";
import {
  makeField,
  makeValue,
} from "../../lib/__tests__/custom-field-details-fixtures";
import { CustomFieldScalarEditor } from "../custom-field-scalar-editor";

const mutateAsync = vi.fn<(variables: unknown) => Promise<unknown>>();

vi.mock("@repo/app/custom-fields/hooks/use-custom-fields", () => ({
  useUpdateCustomFieldValue: () => ({ mutateAsync }),
}));

const PICKED_DATE_ISO = "2026-03-15T00:00:00.000Z";

vi.mock("@repo/design-system/components/ui/date-picker-popover", async () => {
  const { formatDateForInput } = await import(
    "@repo/app/shared/lib/date-utils"
  );
  return {
    DatePickerPopover: ({ value }: { value: Date | null }) => (
      <output data-testid="date-value">
        {value ? formatDateForInput(value) : ""}
      </output>
    ),
  };
});

const ISNT_A_DURATION_RE = /isn't a duration/i;
const FIELD_NAME = "Test Field";

beforeEach(() => {
  mutateAsync.mockReset();
  mutateAsync.mockResolvedValue({});
});

describe("TEXT", () => {
  const field = textField();

  it("adopts a new server value while idle but keeps typed text while focused", () => {
    const { rerender } = render(
      editor(field, makeValue(field, { textValue: "one" }))
    );
    rerender(editor(field, makeValue(field, { textValue: "two" })));
    expect(input()).toHaveValue("two");

    fireEvent.focus(input());
    fireEvent.change(input(), { target: { value: "typing" } });
    rerender(editor(field, makeValue(field, { textValue: "three" })));

    expect(input()).toHaveValue("typing");
  });

  it("shows an empty box for an unloaded value and adopts server updates after a blur", () => {
    const { rerender } = render(editor(field));
    expect(input()).toHaveValue("");

    fireEvent.focus(input());
    fireEvent.blur(input());
    rerender(editor(field, makeValue(field, { textValue: "later" })));

    expect(input()).toHaveValue("later");
  });

  it.each([
    ["  Updated text  ", "Updated text"],
    ["   ", null],
  ])("writes %j as %j", (typed, written) => {
    render(editor(field, makeValue(field, { textValue: "initial" })));
    typeAndBlur(typed);

    expect(mutateAsync).toHaveBeenCalledTimes(1);
    expect(mutateAsync).toHaveBeenCalledWith({
      fieldId: field.id,
      value: written,
    });
  });
});

describe("NUMBER display", () => {
  it.each([
    [
      "no format, default precision",
      { numberFormat: NumberFormat.None },
      1.5,
      "1.50",
    ],
    [
      "currency",
      { numberFormat: NumberFormat.Currency, precision: 0 },
      2,
      "$2",
    ],
    [
      "percentage",
      { numberFormat: NumberFormat.Percentage, precision: 1 },
      12.5,
      "12.5%",
    ],
    [
      "custom label with no position (prefix)",
      { numberFormat: NumberFormat.Custom, precision: 0, customLabel: "pts" },
      3,
      "pts 3",
    ],
    [
      "custom label as suffix",
      {
        numberFormat: NumberFormat.Custom,
        precision: 0,
        customLabel: "pts",
        customLabelPosition: LabelPosition.Suffix,
      },
      3,
      "3 pts",
    ],
    [
      "custom format with no label",
      { numberFormat: NumberFormat.Custom, precision: 0 },
      3,
      "3",
    ],
  ])(
    "formats %s when the server sent no display value",
    (_label, extra, numberValue, expected) => {
      const field = numberField(extra);
      render(editor(field, makeValue(field, { numberValue })));

      expect(input()).toHaveValue(expected);
    }
  );

  it.each([
    [
      "a prefix label",
      { customLabel: "pts", customLabelPosition: LabelPosition.Prefix },
      "pts 7",
    ],
    [
      "a suffix label",
      { customLabel: "hrs", customLabelPosition: LabelPosition.Suffix },
      "7 hrs",
    ],
  ])(
    "renders %s beside the input on only one side",
    (_label, extra, display) => {
      const field = numberField({
        numberFormat: NumberFormat.Custom,
        ...extra,
      });
      render(
        editor(
          field,
          makeValue(field, { numberValue: 7, displayValue: display })
        )
      );

      const spans = adornments();
      expect(spans.map((span) => span.textContent)).toEqual([
        extra.customLabel,
      ]);
      const labelFirst = extra.customLabelPosition === LabelPosition.Prefix;
      expect(input().parentElement?.firstElementChild === spans[0]).toBe(
        labelFirst
      );
    }
  );

  it.each([
    [
      "no format with a stale prefix label",
      {
        numberFormat: NumberFormat.None,
        customLabel: "pts",
        customLabelPosition: LabelPosition.Prefix,
      },
      [],
    ],
    [
      "no format with a stale suffix label",
      {
        numberFormat: NumberFormat.None,
        customLabel: "hrs",
        customLabelPosition: LabelPosition.Suffix,
      },
      [],
    ],
    [
      "percentage with a stale label",
      { numberFormat: NumberFormat.Percentage, customLabel: "pts" },
      ["%"],
    ],
    ["custom format with no label", { numberFormat: NumberFormat.Custom }, []],
  ])("renders only the adornments owned by %s", (_label, extra, expected) => {
    render(editor(numberField(extra)));

    expect(adornments().map((span) => span.textContent)).toEqual(expected);
  });

  it("shows the server display value idle and the raw number while focused", () => {
    const field = numberField({ numberFormat: NumberFormat.Currency });
    render(
      editor(
        field,
        makeValue(field, { numberValue: 1234.5, displayValue: "$1,234.50" })
      )
    );
    expect(input()).toHaveValue("$1,234.50");

    fireEvent.focus(input());
    expect(input()).toHaveValue("1234.5");
  });

  it("shows an empty box for an unloaded number", () => {
    render(editor(numberField()));

    expect(input()).toHaveValue("");
  });

  it("adopts a new server number while idle and keeps typed digits mid-edit", () => {
    const field = numberField({ precision: 0 });
    const { rerender } = render(
      editor(field, makeValue(field, { numberValue: 1 }))
    );
    rerender(editor(field, makeValue(field, { numberValue: 9 })));
    fireEvent.focus(input());
    expect(input()).toHaveValue("9");

    fireEvent.change(input(), { target: { value: "5" } });
    rerender(editor(field, makeValue(field, { numberValue: 3 })));

    expect(input()).toHaveValue("5");
  });

  it.each([
    ["clearing", ""],
    ["a valid number", "8"],
  ])(
    "returns to the stored display value after blurring with %s",
    (_label, typed) => {
      const field = numberField();
      render(
        editor(field, makeValue(field, { numberValue: 7, displayValue: "7" }))
      );
      typeAndBlur(typed);

      expect(input()).toHaveValue("7");
    }
  );
});

describe("NUMBER parse", () => {
  it.each([
    ["1.5", 1.5],
    ["0", 0],
    ["-3", -3],
    ["0x10", 16],
    ["   ", null],
  ])("writes %j as %j", (raw, expected) => {
    render(editor(numberField()));
    typeAndBlur(raw);

    expect(mutateAsync).toHaveBeenCalledTimes(1);
    expect(mutateAsync).toHaveBeenCalledWith({
      fieldId: "number",
      value: expected,
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each(["1e999", "-1e999", "12abc", "1,234", "+", ".", "Infinity"])(
    "rejects %s without writing and keeps the typed text on screen",
    (raw) => {
      render(editor(numberField()));
      typeAndBlur(raw);

      expect(mutateAsync).not.toHaveBeenCalled();
      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent(INLINE_SCALAR_NUMBER_INVALID_MESSAGE);
      expect(alert.id).not.toBe("");
      expect(input()).toHaveAttribute("aria-invalid", "true");
      expect(input()).toHaveAttribute("aria-describedby", alert.id);
      expect(input()).toHaveValue(raw);
    }
  );

  it("clears the error once the user types again", () => {
    render(editor(numberField()));
    typeAndBlur("1e999");
    expect(screen.getByRole("alert")).toBeVisible();

    fireEvent.change(input(), { target: { value: "1e9" } });

    expect(screen.queryByRole("alert")).toBeNull();
    expect(input()).toHaveAttribute("aria-invalid", "false");
    expect(input()).not.toHaveAttribute("aria-describedby");
  });

  it("gives two editors of the same field distinct alert ids", () => {
    const field = numberField();
    render(
      <>
        {editor(field, undefined, "entity-1")}
        {editor(field, undefined, "entity-2")}
      </>
    );
    const inputs = screen.getAllByRole("textbox", { name: FIELD_NAME });
    for (const box of inputs) {
      fireEvent.focus(box);
      fireEvent.change(box, { target: { value: "1e999" } });
      fireEvent.blur(box);
    }

    const alerts = screen.getAllByRole("alert");
    expect(alerts).toHaveLength(2);
    expect(alerts[0].id).not.toBe(alerts[1].id);
    expect(inputs[0]).toHaveAttribute("aria-describedby", alerts[0].id);
    expect(inputs[1]).toHaveAttribute("aria-describedby", alerts[1].id);
  });

  it.each([
    ["beneath a currency prefix", NumberFormat.Currency, "$"],
    ["beneath a percentage suffix", NumberFormat.Percentage, "%"],
  ])("renders the error row %s", (_label, numberFormat, adornment) => {
    render(editor(numberField({ numberFormat })));
    typeAndBlur("12abc");

    expect(screen.getByText(adornment)).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent(
      INLINE_SCALAR_NUMBER_INVALID_MESSAGE
    );
    expect(mutateAsync).not.toHaveBeenCalled();
  });
});

describe("DURATION", () => {
  const field = numberField({ numberFormat: NumberFormat.Duration });

  it("falls back to the plain numeric editor when the flag is off", () => {
    render(editor(field));
    typeAndBlur("4320000");

    expect(mutateAsync).toHaveBeenCalledWith({
      fieldId: field.id,
      value: 4_320_000,
    });
  });

  it("parses a human span and writes whole milliseconds", () => {
    render(durationEditor(field));
    typeAndBlur("1h 12m");

    expect(mutateAsync).toHaveBeenCalledWith({
      fieldId: field.id,
      value: 4_320_000,
    });
  });

  it("renders a stored 0 as '0s' and an unset value as empty", () => {
    const { unmount } = render(
      durationEditor(field, makeValue(field, { numberValue: 0 }))
    );
    expect(input()).toHaveValue("0s");
    unmount();

    render(durationEditor(field));
    expect(input()).toHaveValue("");
  });

  it("opens on the server display value for a stored duration", () => {
    render(durationEditor(field, durationValue(field, 4_320_000, "72m")));

    expect(input()).toHaveValue("72m");
    expect(input()).toHaveAttribute("aria-invalid", "false");
  });

  it("follows server updates while idle, including after a blur, but not mid-edit", () => {
    const { rerender } = render(
      durationEditor(field, durationValue(field, 60_000, "1m"))
    );
    rerender(durationEditor(field, durationValue(field, 120_000, "2m")));
    expect(input()).toHaveValue("2m");

    fireEvent.focus(input());
    fireEvent.change(input(), { target: { value: "5m" } });
    rerender(durationEditor(field, durationValue(field, 180_000, "3m")));
    expect(input()).toHaveValue("5m");

    fireEvent.blur(input());
    expect(mutateAsync).toHaveBeenLastCalledWith({
      fieldId: field.id,
      value: 300_000,
    });
    rerender(durationEditor(field, durationValue(field, 300_000, "5m 0s")));
    expect(input()).toHaveValue("5m 0s");
  });

  it("treats whitespace as a clear", () => {
    render(durationEditor(field, durationValue(field, 60_000, "1m")));
    typeAndBlur("   ");

    expect(mutateAsync).toHaveBeenCalledWith({
      fieldId: field.id,
      value: null,
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("surfaces a field-scoped error and writes nothing on unparseable input", () => {
    render(durationEditor(field));
    typeAndBlur("not a duration");

    expect(mutateAsync).not.toHaveBeenCalled();
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(ISNT_A_DURATION_RE);
    expect(alert.id).toBe(`duration-error-${field.id}`);
    expect(input()).toHaveAccessibleDescription(ISNT_A_DURATION_RE);
    expect(input()).toHaveAttribute("aria-invalid", "true");
  });
});

describe("DATE", () => {
  it("adopts a new server date", () => {
    const field = makeField("date", CustomFieldType.Date, { name: FIELD_NAME });
    const { rerender } = render(
      editor(
        field,
        makeValue(field, { dateValue: new Date("2026-01-01T00:00:00.000Z") })
      )
    );
    expect(screen.getByTestId("date-value")).toHaveTextContent("2026-01-01");

    rerender(
      editor(field, makeValue(field, { dateValue: new Date(PICKED_DATE_ISO) }))
    );

    expect(screen.getByTestId("date-value")).toHaveTextContent("2026-03-15");
  });

  it("renders the date picker empty for an Invalid Date value instead of throwing (ISS-8884)", () => {
    const field = makeField("date", CustomFieldType.Date, { name: FIELD_NAME });
    render(
      editor(
        field,
        makeValue(field, { dateValue: new Date("2026-99-99T00:00:00.000Z") })
      )
    );

    expect(screen.getByTestId("date-value")).toBeEmptyDOMElement();
  });
});

function editor(
  field: CustomFieldWithOptions,
  value?: CustomFieldValueDetail,
  entityId = "entity-1"
) {
  return (
    <CustomFieldScalarEditor
      customField={field}
      entityId={entityId}
      entityType={CustomFieldEntityType.Session}
      key={entityId}
      value={value}
    />
  );
}

function durationEditor(
  field: CustomFieldWithOptions,
  value?: CustomFieldValueDetail
) {
  return (
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({
        enabledFlags: [CUSTOM_FIELD_DURATION_FORMAT_FEATURE_FLAG_KEY],
      })}
    >
      {editor(field, value)}
    </FeatureFlagAdapterProvider>
  );
}

function textField() {
  return makeField("text", CustomFieldType.Text, { name: FIELD_NAME });
}

function numberField(extra: Partial<CustomFieldWithOptions> = {}) {
  return makeField("number", CustomFieldType.Number, {
    name: FIELD_NAME,
    numberFormat: NumberFormat.None,
    ...extra,
  });
}

function durationValue(
  field: CustomFieldWithOptions,
  ms: number,
  display: string
) {
  return makeValue(field, { numberValue: ms, displayValue: display });
}

function input() {
  return screen.getByRole("textbox", { name: FIELD_NAME });
}

function adornments() {
  return Array.from(
    input().parentElement?.querySelectorAll(":scope > span") ?? []
  );
}

function typeAndBlur(text: string) {
  fireEvent.focus(input());
  fireEvent.change(input(), { target: { value: text } });
  fireEvent.blur(input());
}
