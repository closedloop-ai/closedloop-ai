import { storedCalendarDay } from "@repo/api/src/constants";
import type { CustomFieldValueDetail } from "@repo/api/src/types/custom-field";
import { CustomFieldType } from "@repo/api/src/types/custom-field";
import { isCustomFieldDateYearInRange } from "@repo/api/src/types/custom-field-date";
import {
  formatCustomFieldDurationMs,
  parseCustomFieldDurationMs,
} from "@repo/api/src/types/custom-field-duration";
import { dateValueAsDate } from "./date-value";
import { parseFiniteNumberInput } from "./finite-number-input";

export const CustomFieldEditor = {
  Scalar: "scalar",
  Choice: "choice",
  People: "people",
  Reference: "reference",
  None: "none",
} as const;
export type CustomFieldEditor =
  (typeof CustomFieldEditor)[keyof typeof CustomFieldEditor];

export const CUSTOM_FIELD_EDITOR = {
  [CustomFieldType.Text]: CustomFieldEditor.Scalar,
  [CustomFieldType.Number]: CustomFieldEditor.Scalar,
  [CustomFieldType.Date]: CustomFieldEditor.Scalar,
  [CustomFieldType.Enum]: CustomFieldEditor.Choice,
  [CustomFieldType.MultiEnum]: CustomFieldEditor.Choice,
  [CustomFieldType.People]: CustomFieldEditor.People,
  [CustomFieldType.Reference]: CustomFieldEditor.Reference,
  [CustomFieldType.ReferenceMulti]: CustomFieldEditor.Reference,
} as const satisfies Record<CustomFieldType, CustomFieldEditor>;

export type ScalarCustomFieldType = {
  [T in CustomFieldType]: (typeof CUSTOM_FIELD_EDITOR)[T] extends typeof CustomFieldEditor.Scalar
    ? T
    : never;
}[CustomFieldType];

export const CustomFieldValueRejection = {
  InvalidNumber: "invalid_number",
  InvalidDate: "invalid_date",
  InvalidDuration: "invalid_duration",
} as const;
export type CustomFieldValueRejection =
  (typeof CustomFieldValueRejection)[keyof typeof CustomFieldValueRejection];

export const CustomFieldValueParseOutcome = {
  Value: "value",
  Cleared: "cleared",
  Rejected: "rejected",
} as const;
export type CustomFieldValueParseOutcome =
  (typeof CustomFieldValueParseOutcome)[keyof typeof CustomFieldValueParseOutcome];

export type CustomFieldValueParse<TValue = string | number> =
  | {
      outcome: typeof CustomFieldValueParseOutcome.Value;
      value: TValue;
    }
  | { outcome: typeof CustomFieldValueParseOutcome.Cleared }
  | {
      outcome: typeof CustomFieldValueParseOutcome.Rejected;
      reason: CustomFieldValueRejection;
    };

export type CustomFieldValueCodec<TValue = string | number> = {
  parse: (draft: string) => CustomFieldValueParse<TValue>;
  toDraft: (value?: CustomFieldValueDetail) => string;
};

const CALENDAR_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const CUSTOM_FIELD_SCALAR_CODEC = {
  [CustomFieldType.Text]: { parse: parseTextDraft, toDraft: textToDraft },
  [CustomFieldType.Number]: { parse: parseNumberDraft, toDraft: numberToDraft },
  [CustomFieldType.Date]: { parse: parseDateDraft, toDraft: dateToDraft },
} satisfies Record<ScalarCustomFieldType, CustomFieldValueCodec>;

const CODEC_BY_FIELD_TYPE: Record<string, CustomFieldValueCodec> =
  Object.assign(Object.create(null), CUSTOM_FIELD_SCALAR_CODEC);

const EDITOR_BY_FIELD_TYPE: Record<string, CustomFieldEditor> = Object.assign(
  Object.create(null),
  CUSTOM_FIELD_EDITOR
);

export function resolveCustomFieldEditor(fieldType: string): CustomFieldEditor {
  return EDITOR_BY_FIELD_TYPE[fieldType] ?? CustomFieldEditor.None;
}

export function resolveCustomFieldScalarCodec(
  fieldType: string
): CustomFieldValueCodec | null {
  return CODEC_BY_FIELD_TYPE[fieldType] ?? null;
}

export function customFieldScalarCodec<T extends ScalarCustomFieldType>(
  fieldType: T
): (typeof CUSTOM_FIELD_SCALAR_CODEC)[T] {
  return CUSTOM_FIELD_SCALAR_CODEC[fieldType];
}

export const CLEARED_CUSTOM_FIELD_VALUE: {
  outcome: typeof CustomFieldValueParseOutcome.Cleared;
} = { outcome: CustomFieldValueParseOutcome.Cleared };

export function rejectCustomFieldValue(reason: CustomFieldValueRejection): {
  outcome: typeof CustomFieldValueParseOutcome.Rejected;
  reason: CustomFieldValueRejection;
} {
  return { outcome: CustomFieldValueParseOutcome.Rejected, reason };
}

function parseOrClear<TValue>(
  draft: string,
  parse: (trimmed: string) => CustomFieldValueParse<TValue>
): CustomFieldValueParse<TValue> {
  const trimmed = draft.trim();
  if (trimmed === "") {
    return CLEARED_CUSTOM_FIELD_VALUE;
  }
  return parse(trimmed);
}

function parseTextDraft(draft: string): CustomFieldValueParse<string> {
  return parseOrClear(draft, (trimmed) => ({
    outcome: CustomFieldValueParseOutcome.Value,
    value: trimmed,
  }));
}

function parseNumberDraft(draft: string): CustomFieldValueParse<number> {
  return parseOrClear(draft, (trimmed) => {
    const parsed = parseFiniteNumberInput(trimmed);
    if (parsed === null) {
      return rejectCustomFieldValue(CustomFieldValueRejection.InvalidNumber);
    }
    return { outcome: CustomFieldValueParseOutcome.Value, value: parsed };
  });
}

function parseDateDraft(draft: string): CustomFieldValueParse<string> {
  return parseOrClear(draft, (trimmed) => {
    if (
      !(
        CALENDAR_DATE_PATTERN.test(trimmed) &&
        isCustomFieldDateYearInRange(new Date(trimmed))
      )
    ) {
      return rejectCustomFieldValue(CustomFieldValueRejection.InvalidDate);
    }
    return { outcome: CustomFieldValueParseOutcome.Value, value: trimmed };
  });
}

export function parseCustomFieldDurationDraft(
  draft: string
): CustomFieldValueParse<number> {
  return parseOrClear(draft, (trimmed) => {
    const milliseconds = parseCustomFieldDurationMs(trimmed);
    if (milliseconds === null) {
      return rejectCustomFieldValue(CustomFieldValueRejection.InvalidDuration);
    }
    return { outcome: CustomFieldValueParseOutcome.Value, value: milliseconds };
  });
}

export const CUSTOM_FIELD_DURATION_CODEC: CustomFieldValueCodec<number> = {
  parse: parseCustomFieldDurationDraft,
  toDraft: (value) => {
    const storedMs = value?.numberValue ?? null;
    if (storedMs === null) {
      return "";
    }
    return value?.displayValue ?? formatCustomFieldDurationMs(storedMs);
  },
};

function textToDraft(value?: CustomFieldValueDetail): string {
  return value?.textValue ?? "";
}

function numberToDraft(value?: CustomFieldValueDetail): string {
  return value?.numberValue == null ? "" : String(value.numberValue);
}

function dateToDraft(value?: CustomFieldValueDetail): string {
  const date = dateValueAsDate(value);
  if (date) {
    return storedCalendarDay(date).toISOString().slice(0, 10);
  }
  const raw = value?.dateValue;
  return typeof raw === "string" ? raw : "";
}
