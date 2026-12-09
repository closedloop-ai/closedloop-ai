import type {
  CustomField as PrismaCustomField,
  CustomFieldEnumOption as PrismaCustomFieldEnumOption,
} from "@repo/database";

export const CUSTOM_FIELD_UPDATE_FIELDS = [
  "name",
  "description",
  "precision",
  "numberFormat",
  "currencyCode",
  "customLabel",
  "customLabelPosition",
  "entityTypes",
  "referenceTargetSources",
  "showInTable",
  "isSearchable",
  "isSortable",
] as const satisfies readonly (keyof PrismaCustomField)[];

export const CUSTOM_FIELD_UPDATE_SELECT = {
  name: true,
  description: true,
  precision: true,
  numberFormat: true,
  currencyCode: true,
  customLabel: true,
  customLabelPosition: true,
  entityTypes: true,
  referenceTargetSources: true,
  showInTable: true,
  isSearchable: true,
  isSortable: true,
  fieldType: true,
} as const satisfies Record<
  (typeof CUSTOM_FIELD_UPDATE_FIELDS)[number] | "fieldType",
  true
>;

export const ENUM_OPTION_UPDATE_FIELDS = [
  "name",
  "color",
  "enabled",
] as const satisfies readonly (keyof PrismaCustomFieldEnumOption)[];
