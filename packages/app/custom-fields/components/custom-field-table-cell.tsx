"use client";

import type {
  CustomFieldReferenceSearchResponse,
  CustomFieldReferenceTarget,
  CustomFieldValueDetail,
  CustomFieldWithOptions,
} from "@repo/api/src/types/custom-field";
import { CustomFieldType } from "@repo/api/src/types/custom-field";
import { CUSTOM_FIELD_DATE_MAX } from "@repo/api/src/types/custom-field-date";
import type { BasicUser } from "@repo/api/src/types/user";
import { isDurationFormattedField } from "@repo/app/custom-fields/lib/duration-field";
import { customFieldValueRejectionMessage } from "@repo/app/custom-fields/lib/value-rejection-message";
import { useFeatureFlagEnabledOptional } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { CUSTOM_FIELD_DURATION_FORMAT_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/custom-field-feature-flags";
import { getUserDisplayName } from "@repo/app/shared/lib/user-utils";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table-card";
import { InlineEditFeedback } from "@repo/design-system/components/ui/inline-edit-feedback";
import { Input } from "@repo/design-system/components/ui/input";
import {
  TableChoiceListCell,
  TableReferenceListCell,
} from "@repo/design-system/components/ui/table-cell-list-primitives";
import {
  TableChoiceCell,
  TableDateCell,
  TableNumberCell,
  TablePeopleCell,
  TableTextCell,
} from "@repo/design-system/components/ui/table-cell-primitives";
import type {
  CustomFieldValueCodec,
  CustomFieldValueParse,
  CustomFieldValueRejection,
} from "@repo/lib/custom-fields/custom-field-editor";
import {
  CUSTOM_FIELD_DURATION_CODEC,
  CustomFieldEditor,
  CustomFieldValueParseOutcome,
  CustomFieldValueRejection as Rejection,
  resolveCustomFieldEditor,
  resolveCustomFieldScalarCodec,
} from "@repo/lib/custom-fields/custom-field-editor";
import { dateValueAsDate } from "@repo/lib/custom-fields/date-value";
import { useId, useState } from "react";
import { SharedEnumCustomFieldCell } from "./shared-enum-custom-field-cell";
import { SharedPeopleCustomFieldCell } from "./shared-people-custom-field-cell";
import { SharedReferenceCustomFieldCell } from "./shared-reference-custom-field-cell";
import {
  SharedScalarCustomFieldCell,
  sharedScalarCellCanEdit,
} from "./shared-scalar-custom-field-cell";

export type CustomFieldTableValue = string | number | string[] | null;

export function CustomFieldTableCell({
  field,
  itemLabel,
  loadReferenceOptions,
  onValueChange,
  ownerEntityId,
  peopleOptions = [],
  referenceOptions = [],
  value,
}: {
  field: CustomFieldWithOptions;
  itemLabel: string;
  loadReferenceOptions?: (
    query: string
  ) => Promise<CustomFieldReferenceSearchResponse>;

  onValueChange?: (value: CustomFieldTableValue) => unknown;

  ownerEntityId: string;
  peopleOptions?: readonly BasicUser[];
  referenceOptions?: readonly CustomFieldReferenceTarget[];
  value?: CustomFieldValueDetail;
}) {
  const durationFormatEnabled = useFeatureFlagEnabledOptional(
    CUSTOM_FIELD_DURATION_FORMAT_FEATURE_FLAG_KEY
  );
  if (!onValueChange) {
    return renderCustomFieldTableValue(field, value);
  }

  const editor = resolveCustomFieldEditor(field.fieldType);
  switch (editor) {
    case CustomFieldEditor.Scalar: {
      const codec = resolveScalarCellCodec(field, durationFormatEnabled);
      if (!codec) {
        return renderCustomFieldTableValue(field, value);
      }
      // ISS-8884: a stored DATE the year gate rejected, with no wire text,
      // stays on the legacy editor, the only one that can show and clear it.
      if (sharedScalarCellCanEdit(field, codec, value)) {
        return (
          <SharedScalarCustomFieldCell
            codec={codec}
            field={field}
            itemLabel={itemLabel}
            onValueChange={onValueChange}
            value={value}
          />
        );
      }
      return (
        <EditableScalarCustomFieldCell
          codec={codec}
          field={field}
          itemLabel={itemLabel}
          onValueChange={onValueChange}
          value={value}
        />
      );
    }
    case CustomFieldEditor.Choice:
      return (
        <SharedEnumCustomFieldCell
          field={field}
          itemLabel={itemLabel}
          onValueChange={onValueChange}
          value={value}
        />
      );
    case CustomFieldEditor.People:
      return (
        <SharedPeopleCustomFieldCell
          field={field}
          itemLabel={itemLabel}
          onValueChange={onValueChange}
          options={peopleOptions}
          value={value}
        />
      );
    case CustomFieldEditor.Reference:
      return (
        <SharedReferenceCustomFieldCell
          field={field}
          itemLabel={itemLabel}
          loadOptions={loadReferenceOptions}
          onValueChange={onValueChange}
          options={referenceOptions}
          ownerEntityId={ownerEntityId}
          value={value}
        />
      );
    case CustomFieldEditor.None:
      return renderCustomFieldTableValue(field, value);
    default:
      return assertNoUnhandledEditor(editor);
  }
}

function assertNoUnhandledEditor(editor: never): never {
  throw new Error(`Unhandled custom-field editor: ${String(editor)}`);
}

function EditableScalarCustomFieldCell({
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
  const initialValue = codec.toDraft(value);

  const isPoisonDate =
    field.fieldType === CustomFieldType.Date &&
    value?.dateValue != null &&
    dateValueAsDate(value) === null;
  const dateInput = field.fieldType === CustomFieldType.Date && !isPoisonDate;
  const [draft, setDraft] = useState(initialValue);
  const [editing, setEditing] = useState(false);
  const [touched, setTouched] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const validationErrorId = useId();

  const [seededFrom, setSeededFrom] = useState(initialValue);
  if (seededFrom !== initialValue) {
    setSeededFrom(initialValue);
    if (!(touched && focused) || draft === seededFrom) {
      setDraft(initialValue);
      setTouched(false);
      setValidationError(null);
    }
  }

  const finish = (commit: boolean) => {
    if (commit) {
      const parsed = codec.parse(draft);
      const rejection = scalarRejection(parsed, isPoisonDate, touched);
      if (rejection) {
        setValidationError(customFieldValueRejectionMessage(rejection, draft));
        return;
      }

      if (touched) {
        consumeWrite(
          onValueChange(
            parsed.outcome === CustomFieldValueParseOutcome.Value
              ? parsed.value
              : null
          )
        );
      }
    } else {
      setDraft(initialValue);
    }
    setValidationError(null);
    setTouched(false);
    setEditing(false);
  };

  if (editing) {
    return (
      <div className="flex min-w-0 flex-col gap-1">
        <Input
          aria-describedby={validationError ? validationErrorId : undefined}
          aria-invalid={validationError !== null}
          aria-label={`Edit ${field.name} for ${itemLabel}`}
          autoFocus
          className="h-8"
          max={dateInput ? CUSTOM_FIELD_DATE_MAX : undefined}
          onBlur={() => {
            setFocused(false);
            finish(true);
          }}
          onChange={(event) => {
            setDraft(event.target.value);
            setTouched(true);
            setValidationError(null);
          }}
          onFocus={() => setFocused(true)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              finish(true);
            } else if (event.key === "Escape") {
              event.preventDefault();
              finish(false);
            }
          }}
          type={dateInput ? "date" : "text"}
          value={draft}
        />
        {validationError ? (
          <InlineEditFeedback
            id={validationErrorId}
            message={validationError}
            truncate
          />
        ) : null}
      </div>
    );
  }

  return (
    <button
      aria-label={`Edit ${field.name} for ${itemLabel}`}
      className="flex w-full min-w-0 items-center rounded-md px-1 py-0.5 text-left hover:bg-muted"
      data-grid-primary-editor=""
      onClick={() => setEditing(true)}
      type="button"
    >
      {renderCustomFieldTableValue(field, value)}
    </button>
  );
}

export function renderCustomFieldTableValue(
  field: CustomFieldWithOptions,
  value?: CustomFieldValueDetail
) {
  switch (field.fieldType) {
    case CustomFieldType.Text:
      return <TableTextCell value={value?.textValue} />;
    case CustomFieldType.Number:
      return <TableNumberCell value={value?.displayValue} />;
    case CustomFieldType.Enum:
      return <TableChoiceCell label={value?.enumValue?.name} />;
    case CustomFieldType.MultiEnum:
      return (
        <TableChoiceListCell
          choices={(value?.multiEnumValues ?? []).map((option) => ({
            id: option.id,
            label: option.name,
          }))}
        />
      );
    case CustomFieldType.Date:
      return (
        <TableDateCell
          fullValue={dateValueAsDate(value)?.toISOString()}
          value={value?.displayValue}
        />
      );
    case CustomFieldType.People:
      return (
        <TablePeopleCell
          people={(value?.peopleValues ?? []).map((person) => ({
            avatarUrl: person.avatarUrl ?? undefined,
            name: getUserDisplayName(person),
          }))}
        />
      );
    case CustomFieldType.Reference:
    case CustomFieldType.ReferenceMulti:
      return (
        <TableReferenceListCell
          references={(value?.referenceValues ?? []).map((reference) => ({
            id: reference.id,
            label: reference.slug ?? reference.name,
            tooltip: reference.name,
          }))}
        />
      );
    default:
      return <GridEmptyValue />;
  }
}

function scalarRejection(
  parsed: CustomFieldValueParse,
  isPoisonDate: boolean,
  touched: boolean
): CustomFieldValueRejection | null {
  if (parsed.outcome === CustomFieldValueParseOutcome.Rejected) {
    return parsed.reason;
  }
  if (
    parsed.outcome === CustomFieldValueParseOutcome.Cleared &&
    isPoisonDate &&
    !touched
  ) {
    return Rejection.InvalidDate;
  }
  return null;
}

function resolveScalarCellCodec(
  field: CustomFieldWithOptions,
  durationFormatEnabled: boolean | undefined
): CustomFieldValueCodec | null {
  if (durationFormatEnabled && isDurationFormattedField(field)) {
    return CUSTOM_FIELD_DURATION_CODEC;
  }
  return resolveCustomFieldScalarCodec(field.fieldType);
}

function consumeWrite(result: unknown): void {
  Promise.resolve(result).catch(() => undefined);
}
