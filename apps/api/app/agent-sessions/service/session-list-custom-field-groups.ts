import {
  CustomFieldEntityType,
  CustomFieldType,
} from "@repo/api/src/types/custom-field";
import { customFieldIdOf } from "@repo/api/src/types/document-list-query-capabilities";
import { ListQueryRefusal } from "@repo/api/src/types/list-query-expression";
import { ListQueryTextOrdering } from "@repo/api/src/types/list-query-ordering-semantics";
import {
  SessionCustomFieldGroupSource,
  sessionCustomFieldGroupSource,
} from "@repo/api/src/types/session-custom-field-grouping";
import { Prisma } from "@repo/database";
import {
  customFieldDisplayValueDigestGroupSql,
  customFieldDisplayValueGroupSql,
  customFieldGroupValueSql,
  customFieldReferenceLabelSql,
  customFieldValueRowSql,
} from "@/app/custom-fields/custom-field-list-group-sql";
import {
  type CustomFieldQueryDescriptor,
  customFieldListService,
} from "@/app/documents/custom-field-list-service";
import {
  type ListFieldDefinition,
  ListSqlType,
} from "@/lib/list-compiler/list-definition";
import type { ListReadRefused } from "@/lib/list-compiler/run-list-page";

export type SessionListCustomFieldGroupsResult =
  | { ok: true; fields: Record<string, ListFieldDefinition> }
  | { ok: false; refused: ListReadRefused };

export async function resolveSessionListCustomFieldGroups(
  groupFields: readonly (string | undefined)[],
  organizationId: string
): Promise<SessionListCustomFieldGroupsResult> {
  const fields: Record<string, ListFieldDefinition> = Object.create(null);
  const named = new Map<string, string>();
  for (const field of groupFields) {
    const id = field === undefined ? undefined : customFieldIdOf(field);
    if (field !== undefined && id !== undefined) {
      named.set(field, id);
    }
  }
  if (named.size === 0) {
    return { ok: true, fields };
  }
  const described = await customFieldListService.describeFields(
    [...named.values()],
    organizationId,
    CustomFieldEntityType.Session
  );
  if (!described.ok) {
    return unsupported();
  }
  for (const [field, id] of named) {
    const descriptor = described.value.get(id);
    const group =
      descriptor === undefined
        ? undefined
        : sessionCustomFieldGroup(descriptor);
    if (group === undefined) {
      return unsupported(field);
    }
    fields[field] = { group };
  }
  return { ok: true, fields };
}

function sessionCustomFieldGroup(
  descriptor: CustomFieldQueryDescriptor
): ListFieldDefinition["group"] {
  const source = sessionCustomFieldGroupSource(descriptor.fieldType);
  if (source === SessionCustomFieldGroupSource.DisplayValue) {
    return displayValueGroup(descriptor);
  }
  if (source === undefined) {
    return undefined;
  }
  const valueSql = customFieldGroupValueSql(
    descriptor.fieldType,
    descriptor.id,
    CustomFieldEntityType.Session
  );
  if (valueSql === undefined) {
    return undefined;
  }
  if (descriptor.fieldType === CustomFieldType.Reference) {
    return referenceGroup(descriptor, valueSql);
  }
  if (descriptor.fieldType !== CustomFieldType.Enum) {
    return { valueSql };
  }
  const row = customFieldValueRowSql(
    descriptor.id,
    CustomFieldEntityType.Session
  );
  return {
    valueSql,
    sort: [
      {
        valueSql: Prisma.sql`(SELECT o.sort_order FROM custom_field_values v JOIN custom_field_enum_options o ON o.id = v.enum_value_id WHERE ${row})`,
        type: ListSqlType.Int,
        nullable: true,
        ordering: { kind: "rank" },
      },
    ],
  };
}

function referenceGroup(
  descriptor: CustomFieldQueryDescriptor,
  valueSql: Prisma.Sql
): ListFieldDefinition["group"] {
  const labelSql = customFieldReferenceLabelSql(
    descriptor.id,
    CustomFieldEntityType.Session
  );
  return {
    valueSql,
    labelSql,
    sort: [
      {
        valueSql: labelSql,
        type: ListSqlType.Text,
        nullable: true,
        ordering: { kind: "text", ordering: ListQueryTextOrdering.Natural },
      },
    ],
  };
}

function displayValueGroup(
  descriptor: CustomFieldQueryDescriptor
): ListFieldDefinition["group"] {
  const valueSql = customFieldDisplayValueGroupSql(
    descriptor.id,
    CustomFieldEntityType.Session
  );
  if (descriptor.fieldType !== CustomFieldType.Date) {
    return {
      valueSql: customFieldDisplayValueDigestGroupSql(
        descriptor.id,
        CustomFieldEntityType.Session
      ),
      labelSql: valueSql,
      sort: [
        {
          valueSql,
          type: ListSqlType.Text,
          nullable: true,
          ordering: { kind: "text", ordering: ListQueryTextOrdering.CodeUnit },
        },
      ],
    };
  }
  const row = customFieldValueRowSql(
    descriptor.id,
    CustomFieldEntityType.Session
  );
  return {
    valueSql,
    sort: [
      {
        valueSql: Prisma.sql`(SELECT v.date_value FROM custom_field_values v WHERE ${row})`,
        type: ListSqlType.Timestamp,
        nullable: true,
        ordering: { kind: "scalar" },
      },
    ],
  };
}

function unsupported(field?: string): { ok: false; refused: ListReadRefused } {
  return {
    ok: false,
    refused: {
      code: ListQueryRefusal.UnsupportedField,
      details: field === undefined ? {} : { field },
    },
  };
}
