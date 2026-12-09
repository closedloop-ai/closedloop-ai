import {
  copyValue,
  countValue,
  dateTimeValue,
} from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-design-cells";
import {
  type DetailsField,
  type DetailsFieldId,
  type DetailsFieldValue,
  DetailsReadOnlyKind,
  type DetailsSelfSavingValue,
  isReadOnlyOnlyValue,
} from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-design-model";
import { automaticReason } from "@repo/app/shared/lib/details-lock-copy";
import type { CountNoun } from "@repo/design-system/lib/count-noun";

export type ReadOnlyDetailsEdit = {
  mode: "read-only";
  reason?:
    | { kind: typeof DetailsReadOnlyKind.NotEditable; text: string }
    | { kind: typeof DetailsReadOnlyKind.NotEditable; text?: undefined };
};

export function readOnlyField<Id extends string = DetailsFieldId>(
  id: Id,
  label: string,
  value: DetailsFieldValue,
  edit: ReadOnlyDetailsEdit = { mode: "read-only" }
): DetailsField<Id> {
  if (isReadOnlyOnlyValue(value)) {
    return { id, label, value, edit };
  }
  return { id, label, value, edit };
}

export function automaticField<Id extends string = DetailsFieldId>(
  id: Id,
  label: string,
  value: DetailsFieldValue
): DetailsField<Id> {
  return readOnlyField(id, label, value, {
    mode: "read-only",
    reason: { kind: DetailsReadOnlyKind.NotEditable, text: automaticReason },
  });
}

export function notYetWritableField(
  id: DetailsFieldId,
  label: string,
  value: DetailsFieldValue
): DetailsField<DetailsFieldId> {
  return readOnlyField(id, label, value, {
    mode: "read-only",
    reason: { kind: DetailsReadOnlyKind.NotEditable },
  });
}

export function copyField(
  id: DetailsFieldId,
  label: string,
  text: string | null | undefined
): DetailsField<DetailsFieldId> {
  return automaticField(id, label, copyValue(label, text));
}

export function dateTimeField(
  id: DetailsFieldId,
  label: string,
  value: Date | string | null | undefined
): DetailsField<DetailsFieldId> {
  return automaticField(id, label, dateTimeValue(value));
}

export function countField(
  id: DetailsFieldId,
  label: string,
  count: number | null | undefined,
  noun: CountNoun
): DetailsField<DetailsFieldId> {
  return automaticField(id, label, countValue(count, noun));
}

export function selfSavingField(
  id: DetailsFieldId,
  label: string,
  value: DetailsSelfSavingValue
): DetailsField<DetailsFieldId> {
  return { id, label, value, edit: { mode: "self-saving" } };
}
