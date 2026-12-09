import {
  CustomFieldType,
  type CustomFieldValueDetail,
} from "@repo/api/src/types/custom-field";

export function isCustomFieldValueEmpty(
  value: CustomFieldValueDetail | undefined
): boolean {
  if (value === undefined) {
    return true;
  }
  switch (value.fieldType) {
    case CustomFieldType.Text:
      return value.textValue === null;
    case CustomFieldType.Number:
      return value.numberValue === null;
    case CustomFieldType.Date:
      return value.dateValue === null;
    case CustomFieldType.Enum:
      return value.enumValue === null;
    case CustomFieldType.MultiEnum:
      return value.multiEnumValues.length === 0;
    case CustomFieldType.People:
      return value.peopleValues.length === 0;
    case CustomFieldType.Reference:
    case CustomFieldType.ReferenceMulti:
      return value.referenceValues.length === 0;
    default:
      return unknownTypeIsEmpty(value.fieldType);
  }
}

function unknownTypeIsEmpty(_fieldType: never): false {
  return false;
}
