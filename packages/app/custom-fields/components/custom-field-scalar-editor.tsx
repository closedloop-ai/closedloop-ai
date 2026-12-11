"use client";

import type { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import type {
  CustomFieldEntityType,
  CustomFieldValueDetail,
  CustomFieldWithOptions,
} from "@repo/api/src/types/custom-field";
import { CustomFieldType } from "@repo/api/src/types/custom-field";
import { isDurationFormattedField } from "@repo/app/custom-fields/lib/duration-field";
import { CUSTOM_FIELD_DURATION_FORMAT_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/custom-field-feature-flags";
import type { ScalarCustomFieldType } from "@repo/lib/custom-fields/custom-field-editor";
import { dateValueAsDate } from "@repo/lib/custom-fields/date-value";
import type { ReactNode } from "react";
import { useFeatureFlagEnabledOptional } from "../../shared/feature-flags/use-feature-flag-enabled";
import {
  DateFieldEditor,
  DurationFieldEditor,
  NumberFieldEditor,
  TextFieldEditor,
} from "./custom-field-scalar-value-editors";

const SCALAR_CONTROL = {
  [CustomFieldType.Text]: "text",
  [CustomFieldType.Number]: "number",
  [CustomFieldType.Date]: "date",
} as const satisfies Record<ScalarCustomFieldType, string>;

type ScalarControl = (typeof SCALAR_CONTROL)[ScalarCustomFieldType];

const SCALAR_CONTROL_BY_FIELD_TYPE: Record<string, ScalarControl> =
  Object.assign(Object.create(null), SCALAR_CONTROL);

type ScalarEditorRenderArgs = {
  customField: CustomFieldWithOptions;
  entityId: string;
  entityType: CustomFieldEntityType;
  surface?: ArtifactStatusEditSurface;
  isDurationField: boolean;
  value?: CustomFieldValueDetail;
};

function renderScalarCustomFieldEditor({
  customField,
  entityId,
  entityType,
  surface,
  isDurationField,
  value,
}: ScalarEditorRenderArgs): ReactNode {
  if (isDurationField) {
    return (
      <DurationFieldEditor
        entityId={entityId}
        entityType={entityType}
        fieldId={customField.id}
        fieldName={customField.name}
        surface={surface}
        value={value}
      />
    );
  }

  const control = SCALAR_CONTROL_BY_FIELD_TYPE[customField.fieldType];
  switch (control) {
    case "text":
      return (
        <TextFieldEditor
          entityId={entityId}
          entityType={entityType}
          fieldId={customField.id}
          fieldName={customField.name}
          surface={surface}
          value={value}
        />
      );
    case "number":
      return (
        <NumberFieldEditor
          customLabel={customField.customLabel}
          customLabelPosition={customField.customLabelPosition}
          entityId={entityId}
          entityType={entityType}
          fieldId={customField.id}
          fieldName={customField.name}
          numberFormat={customField.numberFormat}
          precision={customField.precision}
          surface={surface}
          value={value}
        />
      );
    case "date":
      return (
        <DateFieldEditor
          entityId={entityId}
          entityType={entityType}
          fieldId={customField.id}
          initialValue={dateValueAsDate(value)}
          surface={surface}
        />
      );
    default:
      return assertNoUnhandledScalarControl(control);
  }
}

export function CustomFieldScalarEditor({
  customField,
  entityId,
  entityType,
  surface,
  value,
}: Readonly<Omit<ScalarEditorRenderArgs, "isDurationField">>) {
  const durationFormatEnabled = useFeatureFlagEnabledOptional(
    CUSTOM_FIELD_DURATION_FORMAT_FEATURE_FLAG_KEY
  );
  return renderScalarCustomFieldEditor({
    customField,
    entityId,
    entityType,
    surface,
    isDurationField:
      durationFormatEnabled === true && isDurationFormattedField(customField),
    value,
  });
}

function assertNoUnhandledScalarControl(control: never): never {
  throw new Error(`Unhandled scalar custom-field control: ${String(control)}`);
}
