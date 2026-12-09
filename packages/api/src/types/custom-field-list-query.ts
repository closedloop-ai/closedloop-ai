export const CustomFieldFilterOperator = {
  IsAnyOf: "isAnyOf",
  IsEmpty: "isEmpty",
  IsNotEmpty: "isNotEmpty",
} as const;
export type CustomFieldFilterOperator =
  (typeof CustomFieldFilterOperator)[keyof typeof CustomFieldFilterOperator];

export const CustomFieldSortDirection = {
  Asc: "asc",
  Desc: "desc",
} as const;
export type CustomFieldSortDirection =
  (typeof CustomFieldSortDirection)[keyof typeof CustomFieldSortDirection];

export type CustomFieldFilter = {
  fieldId: string;
  operator: CustomFieldFilterOperator;
  values?: string[];
};

export type CustomFieldSort = {
  fieldId: string;
  direction: CustomFieldSortDirection;
};

export const CustomFieldQueryRejection = {
  UnknownField: "unknown_custom_field",
  NotSortable: "custom_field_not_sortable",
  NotFilterable: "custom_field_not_filterable",
  MissingFilterValues: "custom_field_filter_values_required",
  InvalidFilterValue: "custom_field_filter_value_invalid",
  UnsupportedOperator: "custom_field_operator_unsupported",
  UnsupportedFieldType: "custom_field_type_unsupported",
  FilterTooBroad: "custom_field_filter_too_broad",
} as const;
export type CustomFieldQueryRejection =
  (typeof CustomFieldQueryRejection)[keyof typeof CustomFieldQueryRejection];

export const CUSTOM_FIELD_FILTER_MAX_FACETS = 12;

export const CUSTOM_FIELD_FILTER_MAX_VALUES = 100;

export const CUSTOM_FIELD_FILTER_MAX_MATCHED_ENTITIES = 20_000;
