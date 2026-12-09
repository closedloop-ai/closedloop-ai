"use client";

import type {
  CustomFieldValueDetail,
  CustomFieldWithOptions,
} from "@repo/api/src/types/custom-field";
import {
  CustomFieldType,
  NumberFormat,
} from "@repo/api/src/types/custom-field";
import { CUSTOM_FIELD_DATE_MAX } from "@repo/api/src/types/custom-field-date";
import { customFieldValueRejectionMessage } from "@repo/app/custom-fields/lib/value-rejection-message";
import { InlineScalarCell } from "@repo/design-system/components/ui/inline-scalar-cell";
import type { CustomFieldValueCodec } from "@repo/lib/custom-fields/custom-field-editor";
import { CustomFieldValueParseOutcome } from "@repo/lib/custom-fields/custom-field-editor";
import { dateValueAsDate } from "@repo/lib/custom-fields/date-value";
import type { CustomFieldTableValue } from "./custom-field-table-cell";

/**
 * PRD-722 (ISS-9349): the TEXT, NUMBER (and duration) and DATE custom-field
 * grid cells, rendered by the scalar champion instead of this package's own
 * hand-rolled input.
 *
 * Reached through `CustomFieldTableCell`'s SCALAR branch, except a stored
 * DATE the year gate rejected with no wire text, which stays on the legacy
 * editor (`sharedScalarCellCanEdit`, ISS-8884).
 *
 * **What this adapter owes the champion.** The codec that turns the field's
 * value into text and back (ISS-8213's duration codec included, chosen by the
 * dispatcher), the canonical refusal words for a draft the codec cannot parse
 * (ISS-9590), and a commit that can REFUSE: `onValueChange` returns the host's
 * mutation promise, so a rejected write reaches the champion's commit ledger
 * and the confirmed value goes back in the field. The hand-rolled editor
 * closed and kept the refused text in its draft.
 *
 * **What it must not lose.** An untouched cell never writes: the champion
 * commits only a draft that differs from the confirmed text, so a DURATION
 * that opens as "1h 12m" over 4,350,500 ms is never rounded on a blur. A
 * stored DATE the year gate rejected (ISS-8884) is edited as its raw text, so
 * it stays visible and can be emptied to clear it; a healthy one gets the
 * picker, bounded at the last day the field can store. A poison date with no
 * readable text is not handed here at all (see
 * {@link sharedScalarCellCanEdit}).
 */
export function SharedScalarCustomFieldCell({
  codec,
  field,
  itemLabel,
  onValueChange,
  value,
}: {
  codec: CustomFieldValueCodec;
  field: CustomFieldWithOptions;
  itemLabel: string;
  onValueChange: (value: CustomFieldTableValue) => unknown;
  value?: CustomFieldValueDetail;
}) {
  const label = `${field.name} for ${itemLabel}`;
  const draft = codec.toDraft(value);
  const poisonDate = isPoisonDate(field, value);
  const onCommit = (next: string) => {
    const parsed = codec.parse(next);
    if (parsed.outcome === CustomFieldValueParseOutcome.Rejected) {
      return Promise.reject(new Error(parsed.reason));
    }

    return Promise.resolve(
      onValueChange(
        parsed.outcome === CustomFieldValueParseOutcome.Value
          ? parsed.value
          : null
      )
    );
  };

  if (field.fieldType === CustomFieldType.Date && !poisonDate) {
    return (
      <InlineScalarCell
        label={label}
        maxDate={CUSTOM_FIELD_DATE_MAX}
        onCommit={onCommit}
        type="date"
        value={draft}
      />
    );
  }
  const numberResting = numberRestingValue(field, value);
  return (
    <InlineScalarCell
      alignEnd={field.fieldType === CustomFieldType.Number}
      draftRejection={(next) => {
        const parsed = codec.parse(next);
        return parsed.outcome === CustomFieldValueParseOutcome.Rejected
          ? customFieldValueRejectionMessage(parsed.reason, next)
          : null;
      }}
      label={label}
      onCommit={onCommit}
      // ISS-8884: the server's display is readable at rest; editing still
      // starts with the original value so the user can replace or clear it.
      restingValue={
        poisonDate ? (value?.displayValue ?? undefined) : numberResting
      }
      restingValueMatches={
        numberResting === undefined
          ? undefined
          : (next) => {
              const parsed = codec.parse(next);
              return (
                parsed.outcome === CustomFieldValueParseOutcome.Value &&
                parsed.value === value?.numberValue
              );
            }
      }
      value={draft}
    />
  );
}

export function sharedScalarCellCanEdit(
  field: CustomFieldWithOptions,
  codec: CustomFieldValueCodec,
  value?: CustomFieldValueDetail
): boolean {
  return !(isPoisonDate(field, value) && codec.toDraft(value) === "");
}

function isPoisonDate(
  field: CustomFieldWithOptions,
  value?: CustomFieldValueDetail
): boolean {
  return (
    field.fieldType === CustomFieldType.Date &&
    value?.dateValue != null &&
    dateValueAsDate(value) === null
  );
}

function numberRestingValue(
  field: CustomFieldWithOptions,
  value?: CustomFieldValueDetail
): string | undefined {
  if (
    field.fieldType !== CustomFieldType.Number ||
    field.numberFormat === NumberFormat.Duration
  ) {
    return;
  }
  return value?.displayValue ?? undefined;
}
