import {
  CustomFieldEntityType,
  type CustomFieldType,
  CustomFieldType as CustomFieldTypeValues,
} from "@repo/api/src/types/custom-field";
import { isCustomFieldSortAdmitted } from "@repo/api/src/types/custom-field-capabilities";
import { CustomFieldQueryRejection } from "@repo/api/src/types/custom-field-list-query";
import { customFieldIdOf } from "@repo/api/src/types/document-list-query-capabilities";
import {
  type ListFilterClause,
  ListFilterOperator,
  type ListQueryExpression,
  ListQueryRefusal,
} from "@repo/api/src/types/list-query-expression";
import { ListQueryTextOrdering } from "@repo/api/src/types/list-query-ordering-semantics";
import { Prisma } from "@repo/database";
import { parseFiniteNumberInput } from "@repo/lib/custom-fields/finite-number-input";
import { customFieldGroupValueSql } from "@/app/custom-fields/custom-field-list-group-sql";
import {
  type ListFieldDefinition,
  type ListFilterResult,
  type ListSortComponent,
  ListSqlType,
} from "@/lib/list-compiler/list-definition";
import { isPgInstantText } from "@/lib/list-compiler/list-instant";
import type { ListReadRefused } from "@/lib/list-compiler/run-list-page";
import {
  buildCustomFieldFacetPredicate,
  CustomFieldSortSource,
  customFieldSortValueSql,
  resolveCustomFieldSortSource,
} from "./custom-field-list-query";
import {
  type CustomFieldQueryDescriptor,
  customFieldListService,
} from "./custom-field-list-service";
import {
  customFieldFacetSql,
  valueRowSql,
} from "./document-list-custom-field-facet-sql";
import {
  RANGE_OUTSIDE_SQL,
  rangeRejection,
} from "./document-list-custom-field-range-sql";

export type DocumentListCustomFieldsResult =
  | { ok: true; fields: Record<string, ListFieldDefinition> }
  | {
      ok: false;
      refused: ListReadRefused;
      rejection: CustomFieldQueryRejection;
    };

export type DocumentListCustomFieldsOptions = {
  legacyDateValues?: boolean;
  groupFields?: readonly string[];
  facetFields?: readonly string[];
};

export async function resolveDocumentListCustomFields(
  expression: ListQueryExpression,
  organizationId: string,
  options: DocumentListCustomFieldsOptions = {}
): Promise<DocumentListCustomFieldsResult> {
  const named = [
    ...new Set([
      ...(expression.filters ?? []).map((clause) => clause.field),
      ...(expression.sorts ?? []).map((rule) => rule.field),
      ...(options.groupFields ?? []),
      ...(options.facetFields ?? []),
    ]),
  ];
  const fields: Record<string, ListFieldDefinition> = Object.create(null);
  const ids = named.flatMap((field) => {
    const id = customFieldIdOf(field);
    return id === undefined ? [] : [id];
  });
  if (ids.length === 0) {
    return { ok: true, fields };
  }
  const described = await customFieldListService.describeFields(
    ids,
    organizationId,
    CustomFieldEntityType.Document
  );
  if (!described.ok) {
    return refusedFor(described.error);
  }
  for (const [index, field] of named.entries()) {
    const id = customFieldIdOf(field);
    if (id === undefined) {
      continue;
    }
    const descriptor = described.value.get(id);
    if (descriptor === undefined) {
      return refusedFor(CustomFieldQueryRejection.UnknownField, field);
    }
    const built = customFieldDefinition(
      descriptor,
      field,
      index,
      expression,
      options
    );
    if (!built.ok) {
      return built;
    }
    fields[field] = built.definition;
  }
  return { ok: true, fields };
}

function customFieldDefinition(
  descriptor: CustomFieldQueryDescriptor,
  field: string,
  index: number,
  expression: ListQueryExpression,
  options: DocumentListCustomFieldsOptions
):
  | { ok: true; definition: ListFieldDefinition }
  | {
      ok: false;
      refused: ListReadRefused;
      rejection: CustomFieldQueryRejection;
    } {
  const definition: ListFieldDefinition = {};
  const clauses = (expression.filters ?? []).filter(
    (candidate) => candidate.field === field
  );
  for (const clause of clauses) {
    const rejection = clauseRejection(descriptor, clause, options);
    if (rejection !== undefined) {
      return refusedFor(rejection, field);
    }
  }
  if (clauses.length > 0) {
    definition.filter = (filterClause) =>
      customFieldFilter(descriptor, filterClause);
  }
  const facet = customFieldFacet(
    descriptor,
    clauses.length > 0,
    options.facetFields?.includes(field) === true
  );
  if (facet.rejection !== undefined) {
    return refusedFor(facet.rejection, field);
  }
  if (facet.facet !== undefined) {
    definition.facet = facet.facet;
  }
  if (options.groupFields?.includes(field) === true) {
    const group = customFieldGroupSql(descriptor);
    if (group === undefined) {
      return refusedFor(CustomFieldQueryRejection.UnsupportedFieldType, field);
    }
    definition.group = { valueSql: group };
  }
  if ((expression.sorts ?? []).some((rule) => rule.field === field)) {
    const sort = customFieldSort(descriptor, index);
    if (sort === null) {
      return refusedFor(CustomFieldQueryRejection.NotSortable, field);
    }
    definition.sort = [sort.component];
    definition.joinSql = sort.joinSql;
  }
  return { ok: true, definition };
}

function clauseRejection(
  descriptor: CustomFieldQueryDescriptor,
  clause: ListFilterClause,
  options: DocumentListCustomFieldsOptions
): CustomFieldQueryRejection | undefined {
  if (!descriptor.isSearchable) {
    return CustomFieldQueryRejection.NotFilterable;
  }
  if (clause.operator === ListFilterOperator.IsBetween) {
    return rangeRejection(descriptor.fieldType, clause);
  }
  const validated = buildCustomFieldFacetPredicate(descriptor.fieldType, {
    fieldId: descriptor.id,
    operator: clause.operator,
    values:
      clause.operator === ListFilterOperator.IsAnyOf
        ? clause.values.map(String)
        : undefined,
  });
  if (!validated.ok) {
    return validated.error;
  }
  if (
    options.legacyDateValues !== true &&
    !keysetDateValuesReadable(descriptor.fieldType, clause)
  ) {
    return CustomFieldQueryRejection.InvalidFilterValue;
  }
  return undefined;
}

function customFieldSort(
  descriptor: CustomFieldQueryDescriptor,
  index: number
): { component: ListSortComponent; joinSql: Prisma.Sql } | null {
  const source = resolveCustomFieldSortSource(descriptor.fieldType);
  if (
    source === null ||
    !isCustomFieldSortAdmitted(descriptor.fieldType, descriptor.isSortable)
  ) {
    return null;
  }
  const aliases = { value: `cfv${index}`, option: `cfo${index}` };
  const valueSql = customFieldSortValueSql(descriptor.fieldType, aliases);
  if (valueSql === null) {
    return null;
  }
  const value = Prisma.raw(aliases.value);
  const option = Prisma.raw(aliases.option);
  return {
    component: {
      valueSql,
      nullable: true,
      ...SORT_COMPONENT_BY_SOURCE[source],
    },
    joinSql: Prisma.sql`
      LEFT JOIN custom_field_values ${value}
        ON ${value}.entity_id = a.id
       AND ${value}.entity_type = ${CustomFieldEntityType.Document}::"CustomFieldEntityType"
       AND ${value}.custom_field_id = ${descriptor.id}::uuid
       AND ${value}.organization_id = a.organization_id
      LEFT JOIN custom_field_enum_options ${option}
        ON ${option}.id = ${value}.enum_value_id`,
  };
}

const SORT_COMPONENT_BY_SOURCE: Readonly<
  Record<CustomFieldSortSource, Pick<ListSortComponent, "type" | "ordering">>
> = {
  [CustomFieldSortSource.TextValue]: {
    type: ListSqlType.Text,
    ordering: { kind: "text", ordering: ListQueryTextOrdering.Collated },
  },
  [CustomFieldSortSource.DisplayValue]: {
    type: ListSqlType.Text,
    ordering: { kind: "text", ordering: ListQueryTextOrdering.Collated },
  },
  [CustomFieldSortSource.NumberValue]: {
    type: ListSqlType.Float,
    ordering: { kind: "scalar" },
  },
  [CustomFieldSortSource.DateValue]: {
    type: ListSqlType.Timestamp,
    ordering: { kind: "scalar" },
  },
  [CustomFieldSortSource.EnumOptionSortOrder]: {
    type: ListSqlType.Int,
    ordering: { kind: "rank" },
  },
};

function customFieldFilter(
  descriptor: CustomFieldQueryDescriptor,
  clause: ListFilterClause
): ListFilterResult {
  const row = valueRowSql(descriptor.id);
  const presence = PRESENCE_SQL[descriptor.fieldType]();
  switch (clause.operator) {
    case ListFilterOperator.IsAnyOf: {
      const values = VALUE_SQL[descriptor.fieldType](clause.values.map(String));
      const matching = Prisma.sql`EXISTS (SELECT 1 FROM custom_field_values v WHERE ${row} AND ${values})`;
      return {
        ok: true,
        sql:
          clause.includeEmpty === true
            ? Prisma.sql`(${matching} OR NOT EXISTS (SELECT 1 FROM custom_field_values v WHERE ${row} AND ${presence}))`
            : matching,
      };
    }
    case ListFilterOperator.IsBetween: {
      const outside = RANGE_OUTSIDE_SQL[descriptor.fieldType]?.(clause);
      if (outside === undefined) {
        return {
          ok: false,
          refused: {
            code: ListQueryRefusal.UnsupportedOperator,
            details: { field: clause.field, operator: clause.operator },
          },
        };
      }
      const inRange = Prisma.sql`EXISTS (SELECT 1 FROM custom_field_values v WHERE ${row} AND ${presence} AND NOT ${outside})`;
      return {
        ok: true,
        sql:
          clause.includeEmpty === true
            ? Prisma.sql`NOT EXISTS (SELECT 1 FROM custom_field_values v WHERE ${row} AND ${presence} AND ${outside})`
            : inRange,
      };
    }
    case ListFilterOperator.IsNotEmpty:
      return {
        ok: true,
        sql: Prisma.sql`EXISTS (SELECT 1 FROM custom_field_values v WHERE ${row} AND ${presence})`,
      };
    case ListFilterOperator.IsEmpty:
      return {
        ok: true,
        sql: Prisma.sql`NOT EXISTS (SELECT 1 FROM custom_field_values v WHERE ${row} AND ${presence})`,
      };
    default:
      return clause satisfies never;
  }
}

const REFERENCES_SQL = (values?: string[]) =>
  values === undefined
    ? Prisma.sql`EXISTS (SELECT 1 FROM custom_field_value_references r WHERE r.custom_field_value_id = v.id)`
    : Prisma.sql`EXISTS (SELECT 1 FROM custom_field_value_references r WHERE r.custom_field_value_id = v.id AND r.target_artifact_id = ANY(${values}::uuid[]))`;

const PRESENCE_SQL: Readonly<Record<CustomFieldType, () => Prisma.Sql>> = {
  [CustomFieldTypeValues.Text]: () =>
    Prisma.sql`(v.text_value IS NOT NULL AND v.text_value <> '')`,
  [CustomFieldTypeValues.Number]: () => Prisma.sql`v.number_value IS NOT NULL`,
  [CustomFieldTypeValues.Date]: () => Prisma.sql`v.date_value IS NOT NULL`,
  [CustomFieldTypeValues.Enum]: () => Prisma.sql`v.enum_value_id IS NOT NULL`,
  [CustomFieldTypeValues.MultiEnum]: () =>
    Prisma.sql`cardinality(v.multi_enum_value_ids) > 0`,
  [CustomFieldTypeValues.People]: () =>
    Prisma.sql`cardinality(v.people_value_ids) > 0`,
  [CustomFieldTypeValues.Reference]: () => REFERENCES_SQL(),
  [CustomFieldTypeValues.ReferenceMulti]: () => REFERENCES_SQL(),
};

const VALUE_SQL: Readonly<
  Record<CustomFieldType, (values: string[]) => Prisma.Sql>
> = {
  [CustomFieldTypeValues.Text]: (values) =>
    Prisma.sql`v.text_value = ANY(${values}::text[])`,
  [CustomFieldTypeValues.Number]: (values) =>
    Prisma.sql`v.number_value = ANY(${values.map((value) => parseFiniteNumberInput(value))}::float8[])`,
  [CustomFieldTypeValues.Date]: (values) =>
    Prisma.sql`(v.date_value AT TIME ZONE 'UTC') = ANY(${values.map((value) => new Date(value).toISOString())}::timestamptz[])`,
  [CustomFieldTypeValues.Enum]: (values) =>
    Prisma.sql`v.enum_value_id = ANY(${values}::uuid[])`,
  [CustomFieldTypeValues.MultiEnum]: (values) =>
    Prisma.sql`v.multi_enum_value_ids && ${values}::text[]`,
  [CustomFieldTypeValues.People]: (values) =>
    Prisma.sql`v.people_value_ids && ${values}::text[]`,
  [CustomFieldTypeValues.Reference]: (values) => REFERENCES_SQL(values),
  [CustomFieldTypeValues.ReferenceMulti]: (values) => REFERENCES_SQL(values),
};

const REFUSAL_BY_REJECTION: Readonly<
  Record<CustomFieldQueryRejection, ListQueryRefusal>
> = {
  [CustomFieldQueryRejection.UnknownField]: ListQueryRefusal.UnsupportedField,
  [CustomFieldQueryRejection.UnsupportedFieldType]:
    ListQueryRefusal.UnsupportedField,
  [CustomFieldQueryRejection.NotSortable]: ListQueryRefusal.UnsupportedField,
  [CustomFieldQueryRejection.NotFilterable]:
    ListQueryRefusal.UnsupportedOperator,
  [CustomFieldQueryRejection.UnsupportedOperator]:
    ListQueryRefusal.UnsupportedOperator,
  [CustomFieldQueryRejection.MissingFilterValues]: ListQueryRefusal.Malformed,
  [CustomFieldQueryRejection.InvalidFilterValue]: ListQueryRefusal.Malformed,
  [CustomFieldQueryRejection.FilterTooBroad]: ListQueryRefusal.Malformed,
};

function refusedFor(
  rejection: CustomFieldQueryRejection,
  field?: string
): {
  ok: false;
  refused: ListReadRefused;
  rejection: CustomFieldQueryRejection;
} {
  return {
    ok: false,
    refused: {
      code: REFUSAL_BY_REJECTION[rejection],
      details: field === undefined ? {} : { field },
    },
    rejection,
  };
}

function keysetDateValuesReadable(
  fieldType: CustomFieldType,
  clause: ListFilterClause
): boolean {
  return (
    fieldType !== CustomFieldTypeValues.Date ||
    clause.operator !== ListFilterOperator.IsAnyOf ||
    clause.values.every((value) => isPgInstantText(String(value)))
  );
}

function customFieldGroupSql(
  descriptor: CustomFieldQueryDescriptor
): Prisma.Sql | undefined {
  return customFieldGroupValueSql(
    descriptor.fieldType,
    descriptor.id,
    CustomFieldEntityType.Document
  );
}

function customFieldFacet(
  descriptor: CustomFieldQueryDescriptor,
  filtered: boolean,
  requested: boolean
): {
  facet?: NonNullable<ListFieldDefinition["facet"]>;
  rejection?: CustomFieldQueryRejection;
} {
  if (requested && !descriptor.isSearchable) {
    return { rejection: CustomFieldQueryRejection.NotFilterable };
  }
  if (!(filtered || requested)) {
    return {};
  }
  const facet = customFieldFacetSql(descriptor.fieldType, descriptor.id);
  if (facet === undefined && requested) {
    return { rejection: CustomFieldQueryRejection.UnsupportedFieldType };
  }
  return { facet };
}
