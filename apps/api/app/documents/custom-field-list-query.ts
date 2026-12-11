import {
  type CustomFieldType,
  CustomFieldType as CustomFieldTypeValues,
} from "@repo/api/src/types/custom-field";
import {
  CustomFieldFilterSupport,
  resolveCustomFieldFilterSupport,
} from "@repo/api/src/types/custom-field-capabilities";
import {
  type CustomFieldFilter,
  CustomFieldFilterOperator,
  CustomFieldQueryRejection,
} from "@repo/api/src/types/custom-field-list-query";
import {
  type Result,
  Result as ResultHelpers,
} from "@repo/api/src/types/result";
import { Prisma } from "@repo/database";
import { parseFiniteNumberInput } from "@repo/lib/custom-fields/finite-number-input";
import { isPgInstantMs } from "@/lib/list-compiler/list-instant";

export const CustomFieldSortSource = {
  TextValue: "textValue",
  NumberValue: "numberValue",
  DateValue: "dateValue",
  EnumOptionSortOrder: "enumOptionSortOrder",
  DisplayValue: "displayValue",
} as const;
export type CustomFieldSortSource =
  (typeof CustomFieldSortSource)[keyof typeof CustomFieldSortSource];

const SORT_SOURCE_BY_FIELD_TYPE: Record<
  CustomFieldType,
  CustomFieldSortSource | null
> = {
  [CustomFieldTypeValues.Text]: CustomFieldSortSource.TextValue,
  [CustomFieldTypeValues.Number]: CustomFieldSortSource.NumberValue,
  [CustomFieldTypeValues.Date]: CustomFieldSortSource.DateValue,
  [CustomFieldTypeValues.Enum]: CustomFieldSortSource.EnumOptionSortOrder,
  [CustomFieldTypeValues.MultiEnum]: CustomFieldSortSource.DisplayValue,
  [CustomFieldTypeValues.People]: CustomFieldSortSource.DisplayValue,
  [CustomFieldTypeValues.Reference]: null,
  [CustomFieldTypeValues.ReferenceMulti]: null,
};

export function resolveCustomFieldSortSource(
  fieldType: CustomFieldType
): CustomFieldSortSource | null {
  return SORT_SOURCE_BY_FIELD_TYPE[fieldType];
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function buildCustomFieldPresencePredicate(
  fieldType: CustomFieldType
): Record<string, unknown> {
  return PRESENCE_PREDICATE_BY_FIELD_TYPE[fieldType];
}

export function buildCustomFieldValuePredicate(
  fieldType: CustomFieldType,
  values: string[]
): Result<Record<string, unknown>, CustomFieldQueryRejection> {
  return VALUE_PREDICATE_BY_FIELD_TYPE[fieldType](values);
}

export function buildCustomFieldFacetPredicate(
  fieldType: CustomFieldType,
  filter: CustomFieldFilter
): Result<Record<string, unknown>, CustomFieldQueryRejection> {
  const support = resolveCustomFieldFilterSupport(fieldType, filter.operator);
  if (support === CustomFieldFilterSupport.UnsupportedFieldType) {
    return ResultHelpers.err(CustomFieldQueryRejection.UnsupportedFieldType);
  }
  if (support === CustomFieldFilterSupport.UnsupportedOperator) {
    return ResultHelpers.err(CustomFieldQueryRejection.UnsupportedOperator);
  }
  if (filter.operator === CustomFieldFilterOperator.IsAnyOf) {
    if (!filter.values || filter.values.length === 0) {
      return ResultHelpers.err(CustomFieldQueryRejection.MissingFilterValues);
    }
    return buildCustomFieldValuePredicate(fieldType, filter.values);
  }
  if (
    filter.operator === CustomFieldFilterOperator.IsEmpty ||
    filter.operator === CustomFieldFilterOperator.IsNotEmpty
  ) {
    return ResultHelpers.ok(buildCustomFieldPresencePredicate(fieldType));
  }
  const _exhaustive: never = filter.operator;
  return ResultHelpers.err(CustomFieldQueryRejection.UnsupportedOperator);
}

export function sortSourceCarriesEmptyString(
  source: CustomFieldSortSource
): boolean {
  return (
    source === CustomFieldSortSource.TextValue ||
    source === CustomFieldSortSource.DisplayValue
  );
}

export function customFieldSortValueSql(
  fieldType: CustomFieldType,
  aliases: { value: string; option: string }
): Prisma.Sql | null {
  const source = resolveCustomFieldSortSource(fieldType);
  if (source === null) {
    return null;
  }
  const column = Prisma.raw(
    source === CustomFieldSortSource.EnumOptionSortOrder
      ? `${aliases.option}.${SORT_COLUMN_BY_SOURCE[source]}`
      : `${aliases.value}.${SORT_COLUMN_BY_SOURCE[source]}`
  );
  if (sortSourceCarriesEmptyString(source)) {
    return Prisma.sql`NULLIF(${column}, '')`;
  }
  return column;
}

const SORT_COLUMN_BY_SOURCE: Record<CustomFieldSortSource, string> = {
  [CustomFieldSortSource.TextValue]: "text_value",
  [CustomFieldSortSource.NumberValue]: "number_value",
  [CustomFieldSortSource.DateValue]: "date_value",
  [CustomFieldSortSource.EnumOptionSortOrder]: "sort_order",
  [CustomFieldSortSource.DisplayValue]: "display_value",
};

const PRESENCE_PREDICATE_BY_FIELD_TYPE: Record<
  CustomFieldType,
  Record<string, unknown>
> = {
  [CustomFieldTypeValues.Text]: {
    AND: [{ textValue: { not: null } }, { textValue: { not: "" } }],
  },
  [CustomFieldTypeValues.Number]: { numberValue: { not: null } },
  [CustomFieldTypeValues.Date]: { dateValue: { not: null } },
  [CustomFieldTypeValues.Enum]: { enumValueId: { not: null } },
  [CustomFieldTypeValues.MultiEnum]: { multiEnumValueIds: { isEmpty: false } },
  [CustomFieldTypeValues.People]: { peopleValueIds: { isEmpty: false } },
  [CustomFieldTypeValues.Reference]: { references: { some: {} } },
  [CustomFieldTypeValues.ReferenceMulti]: { references: { some: {} } },
};

function numberValuePredicate(
  values: string[]
): Result<Record<string, unknown>, CustomFieldQueryRejection> {
  const numbers: number[] = [];
  for (const value of values) {
    const parsed = parseFiniteNumberInput(value);
    if (parsed === null) {
      return ResultHelpers.err(CustomFieldQueryRejection.InvalidFilterValue);
    }
    numbers.push(parsed);
  }
  return ResultHelpers.ok({ numberValue: { in: numbers } });
}

function enumValuePredicate(
  values: string[]
): Result<Record<string, unknown>, CustomFieldQueryRejection> {
  if (values.some((value) => !UUID_RE.test(value))) {
    return ResultHelpers.err(CustomFieldQueryRejection.InvalidFilterValue);
  }
  return ResultHelpers.ok({ enumValueId: { in: values } });
}

function referenceValuePredicate(
  values: string[]
): Result<Record<string, unknown>, CustomFieldQueryRejection> {
  if (values.some((value) => !UUID_RE.test(value))) {
    return ResultHelpers.err(CustomFieldQueryRejection.InvalidFilterValue);
  }
  return ResultHelpers.ok({
    references: { some: { targetArtifactId: { in: values } } },
  });
}

function dateValuePredicate(
  values: string[]
): Result<Record<string, unknown>, CustomFieldQueryRejection> {
  const dates = values.map((value) => new Date(value));
  if (
    dates.some(
      (date) => Number.isNaN(date.getTime()) || !isPgInstantMs(date.getTime())
    )
  ) {
    return ResultHelpers.err(CustomFieldQueryRejection.InvalidFilterValue);
  }
  return ResultHelpers.ok({ dateValue: { in: dates } });
}

const VALUE_PREDICATE_BY_FIELD_TYPE: Record<
  CustomFieldType,
  (
    values: string[]
  ) => Result<Record<string, unknown>, CustomFieldQueryRejection>
> = {
  [CustomFieldTypeValues.Text]: (values) =>
    ResultHelpers.ok({ textValue: { in: values } }),
  [CustomFieldTypeValues.Number]: numberValuePredicate,
  [CustomFieldTypeValues.Date]: dateValuePredicate,
  [CustomFieldTypeValues.Enum]: enumValuePredicate,
  [CustomFieldTypeValues.MultiEnum]: (values) =>
    ResultHelpers.ok({ multiEnumValueIds: { hasSome: values } }),
  [CustomFieldTypeValues.People]: (values) =>
    ResultHelpers.ok({ peopleValueIds: { hasSome: values } }),
  [CustomFieldTypeValues.Reference]: referenceValuePredicate,
  [CustomFieldTypeValues.ReferenceMulti]: referenceValuePredicate,
};
