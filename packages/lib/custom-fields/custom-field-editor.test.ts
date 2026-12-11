import type { CustomFieldValueDetail } from "@repo/api/src/types/custom-field";
import { CustomFieldType } from "@repo/api/src/types/custom-field";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CUSTOM_FIELD_DURATION_CODEC,
  CUSTOM_FIELD_EDITOR,
  CustomFieldEditor,
  CustomFieldValueParseOutcome,
  CustomFieldValueRejection,
  parseCustomFieldDurationDraft,
  resolveCustomFieldEditor,
  resolveCustomFieldScalarCodec,
} from "./custom-field-editor";

const EXPECTED_EDITOR: Record<string, string> = {
  TEXT: "scalar",
  NUMBER: "scalar",
  DATE: "scalar",
  ENUM: "choice",
  MULTI_ENUM: "choice",
  PEOPLE: "people",
  REFERENCE: "reference",
  REFERENCE_MULTI: "reference",
};

describe("CUSTOM_FIELD_EDITOR", () => {
  it("assigns every field type the editor the grid dispatches to", () => {
    expect({ ...CUSTOM_FIELD_EDITOR }).toEqual(EXPECTED_EDITOR);
  });

  it("gives a scalar codec to exactly the types it sends to the scalar editor", () => {
    const withCodec = Object.values(CustomFieldType).filter(
      (fieldType) => resolveCustomFieldScalarCodec(fieldType) !== null
    );

    const scalarTypes = Object.values(CustomFieldType).filter(
      (fieldType) =>
        resolveCustomFieldEditor(fieldType) === CustomFieldEditor.Scalar
    );

    expect([...withCodec].sort()).toEqual([...scalarTypes].sort());
  });
});

describe("resolveCustomFieldEditor", () => {
  it("offers no editor for a field type this build has no row for", () => {
    expect(resolveCustomFieldEditor("GEO_POINT")).toBe(CustomFieldEditor.None);
  });

  it("offers no editor for an inherited object key", () => {
    expect(resolveCustomFieldEditor("constructor")).toBe(
      CustomFieldEditor.None
    );
    expect(resolveCustomFieldEditor("__proto__")).toBe(CustomFieldEditor.None);
  });

  it("resolves no scalar codec for an unknown or inherited key", () => {
    expect(resolveCustomFieldScalarCodec("GEO_POINT")).toBeNull();
    expect(resolveCustomFieldScalarCodec("constructor")).toBeNull();
  });
});

describe("the scalar codecs", () => {
  it("parses one draft differently per field type", () => {
    const text = parse(CustomFieldType.Text, "12e");
    const numeric = parse(CustomFieldType.Number, "12e");

    expect(text).toEqual({
      outcome: CustomFieldValueParseOutcome.Value,
      value: "12e",
    });
    expect(numeric).toEqual({
      outcome: CustomFieldValueParseOutcome.Rejected,
      reason: CustomFieldValueRejection.InvalidNumber,
    });
  });

  it("reads a blank NUMBER draft as a clear, never as a measured zero", () => {
    expect(parse(CustomFieldType.Number, "   ")).toEqual({
      outcome: CustomFieldValueParseOutcome.Cleared,
    });
  });

  it("keeps a finite number", () => {
    expect(parse(CustomFieldType.Number, " -3.5 ")).toEqual({
      outcome: CustomFieldValueParseOutcome.Value,
      value: -3.5,
    });
  });

  it("refuses a non-finite NUMBER draft", () => {
    expect(parse(CustomFieldType.Number, "1e400")).toEqual({
      outcome: CustomFieldValueParseOutcome.Rejected,
      reason: CustomFieldValueRejection.InvalidNumber,
    });
  });

  it("keeps a calendar DATE draft", () => {
    expect(parse(CustomFieldType.Date, "2026-09-24")).toEqual({
      outcome: CustomFieldValueParseOutcome.Value,
      value: "2026-09-24",
    });
  });

  it("refuses a DATE draft that is not a calendar date", () => {
    expect(parse(CustomFieldType.Date, "0")).toEqual({
      outcome: CustomFieldValueParseOutcome.Rejected,
      reason: CustomFieldValueRejection.InvalidDate,
    });
  });

  it("refuses a calendar DATE draft outside the revivable year range", () => {
    expect(parse(CustomFieldType.Date, "0000-01-01")).toEqual({
      outcome: CustomFieldValueParseOutcome.Rejected,
      reason: CustomFieldValueRejection.InvalidDate,
    });
  });
});

describe("parseCustomFieldDurationDraft", () => {
  it("keeps a parseable span in milliseconds", () => {
    expect(parseCustomFieldDurationDraft("1h 12m")).toEqual({
      outcome: CustomFieldValueParseOutcome.Value,
      value: 4_320_000,
    });
  });

  it("reads a blank draft as a clear", () => {
    expect(parseCustomFieldDurationDraft("  ")).toEqual({
      outcome: CustomFieldValueParseOutcome.Cleared,
    });
  });

  it("reads a bare draft as seconds where the NUMBER codec reads it as a count", () => {
    expect(parseCustomFieldDurationDraft("90")).toEqual({
      outcome: CustomFieldValueParseOutcome.Value,
      value: 90_000,
    });
    expect(parse(CustomFieldType.Number, "90")).toEqual({
      outcome: CustomFieldValueParseOutcome.Value,
      value: 90,
    });
  });

  it("refuses a span whose trailing token carries no unit", () => {
    expect(parseCustomFieldDurationDraft("1h 12")).toEqual({
      outcome: CustomFieldValueParseOutcome.Rejected,
      reason: CustomFieldValueRejection.InvalidDuration,
    });
  });
});

describe("the DURATION codec's toDraft", () => {
  it("opens on the span the read path rendered", () => {
    expect(
      CUSTOM_FIELD_DURATION_CODEC.toDraft(
        durationValue({ displayValue: "1h 12m", numberValue: 4_350_500 })
      )
    ).toBe("1h 12m");
  });

  it("formats the stored milliseconds when the server sent no display value", () => {
    expect(
      CUSTOM_FIELD_DURATION_CODEC.toDraft(
        durationValue({ displayValue: null, numberValue: 90_000 })
      )
    ).toBe("1m 30s");
  });

  it("keeps a measured zero distinct from an unset value", () => {
    expect(
      CUSTOM_FIELD_DURATION_CODEC.toDraft(
        durationValue({ displayValue: null, numberValue: 0 })
      )
    ).toBe("0s");
    expect(
      CUSTOM_FIELD_DURATION_CODEC.toDraft(
        durationValue({ displayValue: null, numberValue: null })
      )
    ).toBe("");
  });
});

describe("the scalar codecs' toDraft", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("opens a TEXT value on its stored text and an unset one empty", () => {
    expect(toDraft(CustomFieldType.Text, { textValue: "hi" })).toBe("hi");
    expect(toDraft(CustomFieldType.Text, { textValue: null })).toBe("");
  });

  it("keeps a stored NUMBER zero distinct from an unset one", () => {
    expect(toDraft(CustomFieldType.Number, { numberValue: 0 })).toBe("0");
    expect(toDraft(CustomFieldType.Number, { numberValue: null })).toBe("");
  });

  it("opens a DATE on the calendar shape its input commits in", () => {
    expect(
      toDraft(CustomFieldType.Date, {
        dateValue: new Date("2026-09-24T00:00:00.000Z"),
      })
    ).toBe("2026-09-24");
  });

  it("opens a DATE stored at local midnight east of UTC on its intended day in Chicago (ISS-15214)", () => {
    vi.stubEnv("TZ", "America/Chicago");
    for (const stored of LOCAL_MIDNIGHTS_OF_DECEMBER_10) {
      expect(
        toDraft(CustomFieldType.Date, { dateValue: new Date(stored) })
      ).toBe("2026-12-10");
    }
  });

  it("keeps an unrevivable DATE's raw text but never a toString artifact", () => {
    expect(
      toDraft(
        CustomFieldType.Date,
        wireDateValue("+010000-01-01T00:00:00.000Z")
      )
    ).toBe("+010000-01-01T00:00:00.000Z");
    expect(toDraft(CustomFieldType.Date, wireDateValue(0))).toBe("");
    expect(
      toDraft(CustomFieldType.Date, {
        dateValue: new Date("2026-99-99T00:00:00.000Z"),
      })
    ).toBe("");
  });
});

function toDraft(
  fieldType: CustomFieldType,
  stored: Partial<CustomFieldValueDetail>
): string {
  const codec = resolveCustomFieldScalarCodec(fieldType);
  if (!codec) {
    throw new Error(`no scalar codec for ${fieldType}`);
  }
  return codec.toDraft(storedValue(stored));
}

function durationValue(stored: Partial<CustomFieldValueDetail>) {
  return storedValue(stored);
}

function storedValue(
  stored: Partial<CustomFieldValueDetail>
): CustomFieldValueDetail {
  return stored as CustomFieldValueDetail;
}

function wireDateValue(dateValue: unknown): Partial<CustomFieldValueDetail> {
  return { dateValue } as Partial<CustomFieldValueDetail>;
}

function parse(fieldType: CustomFieldType, draft: string) {
  const codec = resolveCustomFieldScalarCodec(fieldType);
  if (!codec) {
    throw new Error(`no scalar codec for ${fieldType}`);
  }
  return codec.parse(draft);
}

const LOCAL_MIDNIGHTS_OF_DECEMBER_10 = [
  "2026-12-09T23:00:00.000Z",
  "2026-12-10T00:00:00.000Z",
] as const;
