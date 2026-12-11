import { CustomFieldType } from "@repo/api/src/types/custom-field";
import type { ListGroupHeader } from "@repo/api/src/types/list-page-contract";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import {
  isListCustomFieldColumnId,
  LIST_CUSTOM_FIELD_COLUMN_PREFIX,
} from "@repo/app/custom-fields/lib/list-custom-field-columns";
import type { SessionsCustomFieldsController } from "./sessions-list-custom-fields";

export function sessionsCustomFieldBandLabel(
  columnId: string,
  header: Pick<ListGroupHeader, "key" | "label">,
  firstRow: SessionTableRow | undefined,
  controller: SessionsCustomFieldsController | undefined
): string | undefined {
  const { key } = header;
  if (key === null || !isListCustomFieldColumnId(columnId)) {
    return;
  }
  const fieldId = columnId.slice(LIST_CUSTOM_FIELD_COLUMN_PREFIX.length);
  const shown =
    firstRow && controller
      ? controller.valuesBySessionId
          .get(firstRow.id)
          ?.find((value) => value.customFieldId === fieldId)?.displayValue
      : undefined;
  if (shown) {
    return shown;
  }
  if (header.label) {
    return header.label;
  }
  if (controller === undefined) {
    return;
  }
  const field = controller.fields.find((candidate) => candidate.id === fieldId);
  if (field?.fieldType === CustomFieldType.Enum) {
    return field.enumOptions.find((option) => option.id === key)?.name;
  }
  if (field?.fieldType === CustomFieldType.Reference) {
    return referenceLabel(controller, fieldId, key);
  }
  return;
}

function referenceLabel(
  controller: SessionsCustomFieldsController,
  fieldId: string,
  targetId: string
): string | undefined {
  for (const values of controller.valuesBySessionId.values()) {
    const value = values.find(
      (candidate) =>
        candidate.customFieldId === fieldId &&
        candidate.referenceValues[0]?.id === targetId
    );
    if (value?.displayValue) {
      return value.displayValue;
    }
  }
  return;
}
