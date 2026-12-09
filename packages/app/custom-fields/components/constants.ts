import {
  CustomFieldEntityType,
  CustomFieldType,
} from "@repo/api/src/types/custom-field";

export const FIELD_TYPE_LABELS: Record<CustomFieldType, string> = {
  [CustomFieldType.Text]: "Text",
  [CustomFieldType.Number]: "Number",
  [CustomFieldType.Enum]: "Single select",
  [CustomFieldType.MultiEnum]: "Multi select",
  [CustomFieldType.Date]: "Date",
  [CustomFieldType.People]: "People",
  [CustomFieldType.Reference]: "Reference",
  [CustomFieldType.ReferenceMulti]: "Reference (multi)",
};

export const ENTITY_TYPE_LABELS: Record<CustomFieldEntityType, string> = {
  [CustomFieldEntityType.Project]: "Projects",
  [CustomFieldEntityType.Document]: "Documents",
  [CustomFieldEntityType.Session]: "Sessions",
  [CustomFieldEntityType.Branch]: "Branches",
};

export const CREATABLE_FIELD_TYPES: CustomFieldType[] = [
  CustomFieldType.Text,
  CustomFieldType.Number,
  CustomFieldType.Enum,
  CustomFieldType.MultiEnum,
  CustomFieldType.Date,
  CustomFieldType.People,
];

export const INVALID_DATE_MESSAGE = "Enter a valid date";
