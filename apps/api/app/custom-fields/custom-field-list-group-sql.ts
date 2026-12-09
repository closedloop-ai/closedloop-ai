import {
  type CustomFieldEntityType,
  type CustomFieldType,
  CustomFieldType as CustomFieldTypeValues,
} from "@repo/api/src/types/custom-field";
import { resolveCustomFieldCapabilities } from "@repo/api/src/types/custom-field-capabilities";
import { Prisma } from "@repo/database";

export function customFieldValueRowSql(
  fieldId: string,
  entityType: CustomFieldEntityType
): Prisma.Sql {
  return Prisma.sql`v.organization_id = a.organization_id
    AND v.entity_type = ${entityType}::"CustomFieldEntityType"
    AND v.entity_id = a.id
    AND v.custom_field_id = ${fieldId}::uuid`;
}

export function customFieldGroupValueSql(
  fieldType: CustomFieldType,
  fieldId: string,
  entityType: CustomFieldEntityType
): Prisma.Sql | undefined {
  if (!resolveCustomFieldCapabilities(fieldType).groupable) {
    return undefined;
  }
  const row = customFieldValueRowSql(fieldId, entityType);
  if (fieldType === CustomFieldTypeValues.Enum) {
    return Prisma.sql`(SELECT v.enum_value_id::text FROM custom_field_values v WHERE ${row})`;
  }
  if (fieldType === CustomFieldTypeValues.Reference) {
    return Prisma.sql`(SELECT r.target_artifact_id::text FROM custom_field_values v JOIN custom_field_value_references r ON r.custom_field_value_id = v.id WHERE ${row} ORDER BY r.target_artifact_id LIMIT 1)`;
  }
  return undefined;
}

export function customFieldDisplayValueGroupSql(
  fieldId: string,
  entityType: CustomFieldEntityType
): Prisma.Sql {
  const row = customFieldValueRowSql(fieldId, entityType);
  return Prisma.sql`(SELECT NULLIF(v.display_value, '') FROM custom_field_values v WHERE ${row})`;
}

export function customFieldDisplayValueDigestGroupSql(
  fieldId: string,
  entityType: CustomFieldEntityType
): Prisma.Sql {
  const row = customFieldValueRowSql(fieldId, entityType);
  return Prisma.sql`(SELECT encode(sha256(convert_to(NULLIF(v.display_value, ''), 'UTF8')), 'hex') FROM custom_field_values v WHERE ${row})`;
}

export function customFieldReferenceLabelSql(
  fieldId: string,
  entityType: CustomFieldEntityType
): Prisma.Sql {
  const row = customFieldValueRowSql(fieldId, entityType);
  return Prisma.sql`(SELECT COALESCE(t.slug, t.name) FROM custom_field_values v JOIN custom_field_value_references r ON r.custom_field_value_id = v.id JOIN artifacts t ON t.id = r.target_artifact_id WHERE ${row} ORDER BY r.target_artifact_id LIMIT 1)`;
}
