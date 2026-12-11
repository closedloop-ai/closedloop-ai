import type { ArtifactSubtype, ArtifactType } from "./artifact.js";
import type { CustomFieldFilterOperator } from "./custom-field-list-query.js";
import type { BasicUser } from "./user.js";

export const CustomFieldType = {
  Text: "TEXT",
  Number: "NUMBER",
  Enum: "ENUM",
  MultiEnum: "MULTI_ENUM",
  Date: "DATE",
  People: "PEOPLE",
  Reference: "REFERENCE",
  ReferenceMulti: "REFERENCE_MULTI",
} as const;
export type CustomFieldType =
  (typeof CustomFieldType)[keyof typeof CustomFieldType];

export const ReferenceTargetSource = {
  Artifact: "ARTIFACT",
  Session: "SESSION",
  Issue: "ISSUE",
  Branch: "BRANCH",
} as const;
export type ReferenceTargetSource =
  (typeof ReferenceTargetSource)[keyof typeof ReferenceTargetSource];

/**
 * How a field type's `displayValue` is produced.
 *
 * `CachedOnWrite` denormalizes the string into `custom_field_values.display_value`
 * when the VALUE changes and a read returns that column. `ResolvedOnRead` derives
 * the string from the live rows on every read and never returns the column.
 *
 * This is a statement about the READ, not about persistence. A `ResolvedOnRead`
 * type MAY still write the column for another purpose — PEOPLE does, because it
 * is the sort key (see {@link DISPLAY_VALUE_STRATEGY}) — so do not read this as
 * licence to blank it.
 */
export const DisplayValueStrategy = {
  CachedOnWrite: "CACHED_ON_WRITE",
  ResolvedOnRead: "RESOLVED_ON_READ",
} as const;
export type DisplayValueStrategy =
  (typeof DisplayValueStrategy)[keyof typeof DisplayValueStrategy];

export const DISPLAY_VALUE_STRATEGY: Record<
  CustomFieldType,
  DisplayValueStrategy
> = {
  [CustomFieldType.Text]: DisplayValueStrategy.CachedOnWrite,
  [CustomFieldType.Number]: DisplayValueStrategy.CachedOnWrite,
  [CustomFieldType.Enum]: DisplayValueStrategy.CachedOnWrite,
  [CustomFieldType.MultiEnum]: DisplayValueStrategy.CachedOnWrite,
  [CustomFieldType.Date]: DisplayValueStrategy.CachedOnWrite,
  [CustomFieldType.People]: DisplayValueStrategy.ResolvedOnRead,
  [CustomFieldType.Reference]: DisplayValueStrategy.ResolvedOnRead,
  [CustomFieldType.ReferenceMulti]: DisplayValueStrategy.ResolvedOnRead,
};

export function resolvesDisplayValueOnRead(
  fieldType: CustomFieldType
): boolean {
  return (
    DISPLAY_VALUE_STRATEGY[fieldType] === DisplayValueStrategy.ResolvedOnRead
  );
}

export const CustomFieldEntityType = {
  Project: "PROJECT",
  Document: "DOCUMENT",
  Session: "SESSION",
  Branch: "BRANCH",
} as const;
export type CustomFieldEntityType =
  (typeof CustomFieldEntityType)[keyof typeof CustomFieldEntityType];

export const CUSTOM_FIELD_ENTITY_API_SEGMENT: Record<
  CustomFieldEntityType,
  string
> = {
  [CustomFieldEntityType.Project]: "projects",
  [CustomFieldEntityType.Document]: "documents",
  [CustomFieldEntityType.Session]: "agent-sessions",
  [CustomFieldEntityType.Branch]: "branches",
};

export const NumberFormat = {
  None: "NONE",
  Currency: "CURRENCY",
  Percentage: "PERCENTAGE",
  Custom: "CUSTOM",
  Duration: "DURATION",
} as const;
export type NumberFormat = (typeof NumberFormat)[keyof typeof NumberFormat];

export const LabelPosition = {
  Prefix: "PREFIX",
  Suffix: "SUFFIX",
} as const;
export type LabelPosition = (typeof LabelPosition)[keyof typeof LabelPosition];

export type CustomFieldEnumOption = {
  id: string;
  customFieldId: string;
  name: string;
  color: string;
  enabled: boolean;
  sortOrder: number;
};

export type CreateEnumOptionInput = {
  name: string;
  color?: string;
  enabled?: boolean;
  sortOrder?: number;
};

export type UpdateEnumOptionInput = {
  name?: string;
  color?: string;
  enabled?: boolean;
};

export type CustomField = {
  id: string;
  organizationId: string;
  name: string;
  description: string | null;
  fieldType: CustomFieldType;
  createdById: string | null;
  createdAt: Date;
  updatedAt: Date;
  precision: number | null;
  numberFormat: NumberFormat | null;
  currencyCode: string | null;
  customLabel: string | null;
  customLabelPosition: LabelPosition | null;
  isGlobalToOrg: boolean;
  entityTypes: CustomFieldEntityType[];
  referenceTargetSources: ReferenceTargetSource[];
  showInTable: boolean;
  isSearchable: boolean;
  isSortable: boolean;
  filterOperators?: CustomFieldFilterOperator[];
};

export type CustomFieldWithOptions = CustomField & {
  enumOptions: CustomFieldEnumOption[];
};

export type CreateCustomFieldInput = {
  name: string;
  description?: string;
  fieldType: CustomFieldType;
  precision?: number;
  numberFormat?: NumberFormat;
  currencyCode?: string;
  customLabel?: string;
  customLabelPosition?: LabelPosition;
  enumOptions?: CreateEnumOptionInput[];
  entityTypes?: CustomFieldEntityType[];
  referenceTargetSources?: ReferenceTargetSource[];
  showInTable?: boolean;
  isSearchable?: boolean;
  isSortable?: boolean;
};

export type UpdateCustomFieldInput = {
  id: string;
  name?: string;
  description?: string;
  precision?: number;
  numberFormat?: NumberFormat;
  currencyCode?: string;
  customLabel?: string;
  customLabelPosition?: LabelPosition;
  entityTypes?: CustomFieldEntityType[];
  referenceTargetSources?: ReferenceTargetSource[];
  showInTable?: boolean;
  isSearchable?: boolean;
  isSortable?: boolean;
};

export type CustomFieldSetting = {
  id: string;
  customFieldId: string;
  entityType: CustomFieldEntityType;
  entityId: string;
  isImportant: boolean;
  isRequired: boolean;
  sortOrder: number;
  createdAt: Date;
  customField: CustomField;
};

export type CustomFieldSettingWithOptions = Omit<
  CustomFieldSetting,
  "customField"
> & {
  customField: CustomFieldWithOptions;
};

export type AttachCustomFieldInput = {
  customFieldId: string;
  isImportant?: boolean;
  isRequired?: boolean;
  sortOrder?: number;
};

export type CustomFieldValueDetail = {
  id: string;
  customFieldId: string;
  entityId: string;
  name: string;
  fieldType: CustomFieldType;
  displayValue: string | null;
  showInTable: boolean;
  textValue: string | null;
  numberValue: number | null;
  dateValue: Date | null;
  enumValue: CustomFieldEnumOption | null;
  multiEnumValues: CustomFieldEnumOption[];
  peopleValues: BasicUser[];
  referenceValues: CustomFieldReferenceTarget[];
};

export type CustomFieldReferenceTarget = {
  id: string;
  slug: string | null;
  name: string;
  artifactType: ArtifactType;
  subtype: ArtifactSubtype | null;
  status: string;
};

export const REFERENCE_SEARCH_DEFAULT_LIMIT = 20;

export const REFERENCE_SEARCH_MAX_LIMIT = 50;

export const REFERENCE_RESOLVE_MAX_IDS = 500;

export type CustomFieldReferenceSearchResponse = {
  targets: CustomFieldReferenceTarget[];
  hasMore: boolean;
};

export type CustomFieldReferenceResolveResponse = {
  targets: CustomFieldReferenceTarget[];
  unresolvable: string[];
  labelMatches?: { label: string; id: string }[];
  ambiguousLabels?: string[];
};

export const REFERENCE_TARGET_SEARCH_ORDER_BY = [
  { updatedAt: "desc" },
  { id: "asc" },
] as const;

export const MAX_CUSTOM_FIELDS_PER_ORG = 500;

export const CustomFieldOptionColor = {
  None: "none",
  Red: "red",
  Orange: "orange",
  Yellow: "yellow",
  Green: "green",
  Teal: "teal",
  Blue: "blue",
  Purple: "purple",
  Pink: "pink",
} as const;
export type CustomFieldOptionColor =
  (typeof CustomFieldOptionColor)[keyof typeof CustomFieldOptionColor];
