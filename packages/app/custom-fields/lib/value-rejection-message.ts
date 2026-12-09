import { INLINE_SCALAR_NUMBER_INVALID_MESSAGE } from "@repo/app/shared/lib/inline-scalar-invalid-message";
import type { CustomFieldValueRejection } from "@repo/lib/custom-fields/custom-field-editor";
import { CustomFieldValueRejection as Rejection } from "@repo/lib/custom-fields/custom-field-editor";
import { INVALID_DATE_MESSAGE } from "../components/constants";
import { durationValidationMessage } from "./duration-field";

const CUSTOM_FIELD_VALUE_REJECTION_MESSAGE: Record<
  CustomFieldValueRejection,
  (draft: string) => string
> = {
  [Rejection.InvalidNumber]: () => INLINE_SCALAR_NUMBER_INVALID_MESSAGE,
  [Rejection.InvalidDate]: () => INVALID_DATE_MESSAGE,
  [Rejection.InvalidDuration]: (draft) =>
    durationValidationMessage(draft.trim()),
};

export function customFieldValueRejectionMessage(
  reason: CustomFieldValueRejection,
  draft: string
): string {
  return CUSTOM_FIELD_VALUE_REJECTION_MESSAGE[reason](draft);
}
