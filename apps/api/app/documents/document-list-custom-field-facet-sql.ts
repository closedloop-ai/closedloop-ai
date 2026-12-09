import {
  CustomFieldEntityType,
  type CustomFieldType,
  CustomFieldType as CustomFieldTypeValues,
} from "@repo/api/src/types/custom-field";
import { Prisma } from "@repo/database";
import { customFieldValueRowSql } from "@/app/custom-fields/custom-field-list-group-sql";
import type { ListFieldDefinition } from "@/lib/list-compiler/list-definition";

export function valueRowSql(fieldId: string): Prisma.Sql {
  return customFieldValueRowSql(fieldId, CustomFieldEntityType.Document);
}

export function customFieldFacetSql(
  fieldType: CustomFieldType,
  fieldId: string
): NonNullable<ListFieldDefinition["facet"]> | undefined {
  return FACET_SQL[fieldType]?.(valueRowSql(fieldId));
}

const FACET_SQL: Partial<
  Record<
    CustomFieldType,
    (row: Prisma.Sql) => NonNullable<ListFieldDefinition["facet"]>
  >
> = {
  [CustomFieldTypeValues.Text]: (row) => ({
    valueSql: Prisma.sql`(SELECT NULLIF(v.text_value, '') FROM custom_field_values v WHERE ${row})`,
  }),
  [CustomFieldTypeValues.Enum]: (row) => ({
    valueSql: Prisma.sql`(SELECT v.enum_value_id::text FROM custom_field_values v WHERE ${row})`,
  }),
  [CustomFieldTypeValues.MultiEnum]: (row) => ({
    valueSql: Prisma.sql`COALESCE((SELECT v.multi_enum_value_ids FROM custom_field_values v WHERE ${row}), '{}'::text[])`,
    multiValued: true,
  }),
  [CustomFieldTypeValues.People]: (row) => ({
    valueSql: Prisma.sql`COALESCE((SELECT v.people_value_ids FROM custom_field_values v WHERE ${row}), '{}'::text[])`,
    multiValued: true,
  }),
  [CustomFieldTypeValues.Reference]: (row) => referencesFacet(row),
  [CustomFieldTypeValues.ReferenceMulti]: (row) => referencesFacet(row),
};

function referencesFacet(
  row: Prisma.Sql
): NonNullable<ListFieldDefinition["facet"]> {
  return {
    valueSql: Prisma.sql`ARRAY(SELECT r.target_artifact_id::text FROM custom_field_values v JOIN custom_field_value_references r ON r.custom_field_value_id = v.id WHERE ${row})`,
    multiValued: true,
  };
}
