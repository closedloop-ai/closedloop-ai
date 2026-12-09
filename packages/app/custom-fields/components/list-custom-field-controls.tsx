"use client";

import type {
  CreateCustomFieldInput,
  CustomFieldEntityType,
  CustomFieldWithOptions,
} from "@repo/api/src/types/custom-field";
import {
  CustomFieldTableCell,
  type CustomFieldTableValue,
} from "@repo/app/custom-fields/components/custom-field-table-cell";
import type { EntityListCustomFieldsController } from "@repo/app/custom-fields/hooks/use-entity-list-custom-fields-controller";
import { customFieldOptionColorFromDialogClass } from "@repo/app/custom-fields/lib/option-colors";
import {
  buildTableCustomFieldInput,
  existingCustomFieldOptions,
  TABLE_CUSTOM_FIELD_REFERENCE_SOURCES,
} from "@repo/app/custom-fields/lib/table-custom-field-creation";
import { TableAddFieldDialog } from "@repo/design-system/components/ui/table-add-field-dialog";

export type ListAddFieldController = Pick<
  EntityListCustomFieldsController,
  "availableFields" | "onAddExistingField" | "onCreateField"
>;

export function ListAddFieldDialog({
  controller,
  entityType,
  onOpenChange,
  open,
}: {
  controller?: ListAddFieldController;
  entityType: CustomFieldEntityType;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}) {
  const onCreateField = controller?.onCreateField;
  if (!onCreateField) {
    return null;
  }
  return (
    <TableAddFieldDialog
      existingFields={existingCustomFieldOptions(
        controller?.availableFields ?? []
      )}
      onCreate={async (draft) => {
        const input = buildTableCustomFieldInput(draft, entityType);
        await onCreateField(withCanonicalOptionColors(input));
      }}
      onOpenChange={onOpenChange}
      onSelectExisting={
        controller?.onAddExistingField
          ? async (fieldId) => {
              await controller.onAddExistingField?.(fieldId);
            }
          : undefined
      }
      open={open}
      referenceSources={TABLE_CUSTOM_FIELD_REFERENCE_SOURCES}
    />
  );
}

export function ListCustomFieldCell({
  controller,
  entityId,
  field,
  itemLabel,
}: {
  controller: Pick<
    EntityListCustomFieldsController,
    | "onValueChange"
    | "peopleOptions"
    | "searchReferenceTargets"
    | "valuesByEntityId"
  > & {
    referenceOptions?: Parameters<
      typeof CustomFieldTableCell
    >[0]["referenceOptions"];
  };
  entityId: string;
  field: CustomFieldWithOptions;
  itemLabel: string;
}) {
  const { onValueChange, searchReferenceTargets } = controller;
  const value = controller.valuesByEntityId
    .get(entityId)
    ?.find((candidate) => candidate.customFieldId === field.id);
  return (
    <CustomFieldTableCell
      field={field}
      itemLabel={itemLabel}
      loadReferenceOptions={
        searchReferenceTargets
          ? (query) => searchReferenceTargets(field, entityId, query)
          : undefined
      }
      onValueChange={
        onValueChange
          ? (nextValue: CustomFieldTableValue) =>
              onValueChange(entityId, field, nextValue)
          : undefined
      }
      ownerEntityId={entityId}
      peopleOptions={controller.peopleOptions}
      referenceOptions={controller.referenceOptions}
      value={value}
    />
  );
}

function withCanonicalOptionColors(
  input: CreateCustomFieldInput
): CreateCustomFieldInput {
  if (!input.enumOptions) {
    return input;
  }
  return {
    ...input,
    enumOptions: input.enumOptions.map(({ color, ...option }) => {
      const canonical = customFieldOptionColorFromDialogClass(color);
      return canonical === undefined ? option : { ...option, color: canonical };
    }),
  };
}
