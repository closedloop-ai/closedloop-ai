import {
  CustomFieldEntityType,
  type CustomFieldType,
} from "@repo/api/src/types/custom-field";
import { CustomFieldQueryRejection } from "@repo/api/src/types/custom-field-list-query";
import {
  type Result,
  Result as ResultHelpers,
} from "@repo/api/src/types/result";
import { withDb } from "@repo/database";
import { isUnknownEnumValueError } from "@/lib/db-utils";

export type CustomFieldQueryDescriptor = {
  id: string;
  fieldType: CustomFieldType;
  isSortable: boolean;
  isSearchable: boolean;
};

export const customFieldListService = {
  async describeFields(
    fieldIds: readonly string[],
    organizationId: string,
    entityType: CustomFieldEntityType = CustomFieldEntityType.Document
  ): Promise<
    Result<
      ReadonlyMap<string, CustomFieldQueryDescriptor>,
      CustomFieldQueryRejection
    >
  > {
    try {
      const fields = await withDb((db) =>
        db.customField.findMany({
          where: { id: { in: [...fieldIds] }, organizationId },
          select: {
            id: true,
            fieldType: true,
            isSortable: true,
            isSearchable: true,
            entityTypes: true,
          },
        })
      );
      return ResultHelpers.ok(
        new Map(
          fields
            .filter((field) => field.entityTypes.includes(entityType))
            .map((field) => [
              field.id,
              {
                id: field.id,
                fieldType: field.fieldType,
                isSortable: field.isSortable,
                isSearchable: field.isSearchable,
              },
            ])
        )
      );
    } catch (error) {
      if (isUnknownEnumValueError(error)) {
        return ResultHelpers.err(
          CustomFieldQueryRejection.UnsupportedFieldType
        );
      }
      throw error;
    }
  },
  async describeField(
    fieldId: string,
    organizationId: string,
    entityType: CustomFieldEntityType = CustomFieldEntityType.Document
  ): Promise<Result<CustomFieldQueryDescriptor, CustomFieldQueryRejection>> {
    let field:
      | (CustomFieldQueryDescriptor & { entityTypes: CustomFieldEntityType[] })
      | null;
    try {
      field = await withDb((db) =>
        db.customField.findFirst({
          where: { id: fieldId, organizationId },
          select: {
            id: true,
            fieldType: true,
            isSortable: true,
            isSearchable: true,
            entityTypes: true,
          },
        })
      );
    } catch (error) {
      if (isUnknownEnumValueError(error)) {
        return ResultHelpers.err(
          CustomFieldQueryRejection.UnsupportedFieldType
        );
      }
      throw error;
    }
    if (!field?.entityTypes.includes(entityType)) {
      return ResultHelpers.err(CustomFieldQueryRejection.UnknownField);
    }
    return ResultHelpers.ok({
      id: field.id,
      fieldType: field.fieldType,
      isSortable: field.isSortable,
      isSearchable: field.isSearchable,
    });
  },
};
