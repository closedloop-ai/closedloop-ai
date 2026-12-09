import { CustomFieldType } from "./custom-field.ts";
import { CustomFieldFilterOperator } from "./custom-field-list-query.ts";

export const CustomFieldFilterFacet = {
  None: "none",
  Options: "options",
  Range: "range",
} as const;
export type CustomFieldFilterFacet =
  (typeof CustomFieldFilterFacet)[keyof typeof CustomFieldFilterFacet];

export const GroupEmptyBand = {
  Settable: "settable",
  Undetermined: "undetermined",
} as const;
export type GroupEmptyBand =
  (typeof GroupEmptyBand)[keyof typeof GroupEmptyBand];

export const GROUP_EMPTY_VALUE = "";

type GroupCapability =
  | { groupable: false; emptyBand: typeof GroupEmptyBand.Undetermined }
  | { groupable: true; emptyBand: GroupEmptyBand };

export type CustomFieldCapabilities = {
  sortable: boolean;
  filter: CustomFieldFilterFacet;
} & GroupCapability;

export const CustomFieldCardinality = {
  Single: "single",
  Multi: "multi",
} as const;
export type CustomFieldCardinality =
  (typeof CustomFieldCardinality)[keyof typeof CustomFieldCardinality];

export const CUSTOM_FIELD_CARDINALITY = {
  [CustomFieldType.Text]: CustomFieldCardinality.Single,
  [CustomFieldType.Number]: CustomFieldCardinality.Single,
  [CustomFieldType.Enum]: CustomFieldCardinality.Single,
  [CustomFieldType.MultiEnum]: CustomFieldCardinality.Multi,
  [CustomFieldType.Date]: CustomFieldCardinality.Single,
  [CustomFieldType.People]: CustomFieldCardinality.Multi,
  [CustomFieldType.Reference]: CustomFieldCardinality.Single,
  [CustomFieldType.ReferenceMulti]: CustomFieldCardinality.Multi,
} as const satisfies Record<CustomFieldType, CustomFieldCardinality>;

type CapabilitiesFor<T extends CustomFieldType> =
  (typeof CUSTOM_FIELD_CARDINALITY)[T] extends typeof CustomFieldCardinality.Multi
    ? CustomFieldCapabilities & { groupable: false }
    : CustomFieldCapabilities;

export const CUSTOM_FIELD_CAPABILITIES: {
  [T in CustomFieldType]: CapabilitiesFor<T>;
} = {
  [CustomFieldType.Text]: {
    sortable: true,
    groupable: false,
    emptyBand: GroupEmptyBand.Undetermined,
    filter: CustomFieldFilterFacet.None,
  },
  [CustomFieldType.Number]: {
    sortable: true,
    groupable: false,
    emptyBand: GroupEmptyBand.Undetermined,
    filter: CustomFieldFilterFacet.Range,
  },
  [CustomFieldType.Enum]: {
    sortable: true,
    groupable: true,
    emptyBand: GroupEmptyBand.Settable,
    filter: CustomFieldFilterFacet.Options,
  },
  [CustomFieldType.MultiEnum]: {
    sortable: true,
    groupable: false,
    emptyBand: GroupEmptyBand.Undetermined,
    filter: CustomFieldFilterFacet.Options,
  },
  [CustomFieldType.Date]: {
    sortable: true,
    groupable: false,
    emptyBand: GroupEmptyBand.Undetermined,
    filter: CustomFieldFilterFacet.Range,
  },
  [CustomFieldType.People]: {
    sortable: true,
    groupable: false,
    emptyBand: GroupEmptyBand.Undetermined,
    filter: CustomFieldFilterFacet.Options,
  },
  [CustomFieldType.Reference]: {
    sortable: false,
    groupable: true,
    emptyBand: GroupEmptyBand.Settable,
    filter: CustomFieldFilterFacet.Options,
  },
  [CustomFieldType.ReferenceMulti]: {
    sortable: false,
    groupable: false,
    emptyBand: GroupEmptyBand.Undetermined,
    filter: CustomFieldFilterFacet.Options,
  },
};

const UNKNOWN_FIELD_TYPE_CAPABILITIES: CustomFieldCapabilities = {
  sortable: false,
  groupable: false,
  emptyBand: GroupEmptyBand.Undetermined,
  filter: CustomFieldFilterFacet.None,
};

const CAPABILITIES_BY_FIELD_TYPE: Record<string, CustomFieldCapabilities> =
  Object.assign(Object.create(null), CUSTOM_FIELD_CAPABILITIES);

export function resolveCustomFieldCapabilities(
  fieldType: string
): CustomFieldCapabilities {
  return (
    CAPABILITIES_BY_FIELD_TYPE[fieldType] ?? UNKNOWN_FIELD_TYPE_CAPABILITIES
  );
}

export function isCustomFieldTypeSortable(fieldType: string): boolean {
  return resolveCustomFieldCapabilities(fieldType).sortable;
}

export function isCustomFieldTypeGroupable(fieldType: string): boolean {
  return resolveCustomFieldCapabilities(fieldType).groupable;
}

export function isCustomFieldSortAdmitted(
  fieldType: string,
  isSortable: boolean
): boolean {
  return isSortable && isCustomFieldTypeSortable(fieldType);
}

export const CustomFieldFilterSupport = {
  Supported: "supported",
  UnsupportedOperator: "unsupported_operator",
  UnsupportedFieldType: "unsupported_field_type",
} as const;
export type CustomFieldFilterSupport =
  (typeof CustomFieldFilterSupport)[keyof typeof CustomFieldFilterSupport];

const CUSTOM_FIELD_FILTER_OPERATOR_SUPPORT = {
  [CustomFieldFilterOperator.IsAnyOf]: true,
  [CustomFieldFilterOperator.IsEmpty]: true,
  [CustomFieldFilterOperator.IsNotEmpty]: true,
} as const satisfies Record<CustomFieldFilterOperator, boolean>;

export const SUPPORTED_CUSTOM_FIELD_FILTER_OPERATORS: readonly CustomFieldFilterOperator[] =
  Object.entries(CUSTOM_FIELD_FILTER_OPERATOR_SUPPORT)
    .filter(([, supported]) => supported)
    .map(([operator]) => operator as CustomFieldFilterOperator);

const OPERATOR_SUPPORTED_BY_NAME: Record<string, boolean> = Object.assign(
  Object.create(null),
  CUSTOM_FIELD_FILTER_OPERATOR_SUPPORT
);

export function resolveCustomFieldFilterSupport(
  fieldType: string,
  operator: string
): CustomFieldFilterSupport {
  if (!Object.hasOwn(CAPABILITIES_BY_FIELD_TYPE, fieldType)) {
    return CustomFieldFilterSupport.UnsupportedFieldType;
  }
  return OPERATOR_SUPPORTED_BY_NAME[operator]
    ? CustomFieldFilterSupport.Supported
    : CustomFieldFilterSupport.UnsupportedOperator;
}

export function resolveServedCustomFieldFilterOperators(
  fieldType: string
): CustomFieldFilterOperator[] {
  return SUPPORTED_CUSTOM_FIELD_FILTER_OPERATORS.filter(
    (operator) =>
      resolveCustomFieldFilterSupport(fieldType, operator) ===
      CustomFieldFilterSupport.Supported
  );
}
