import {
  type CustomFieldType,
  CustomFieldType as CustomFieldTypeValues,
} from "@repo/api/src/types/custom-field";
import { CustomFieldQueryRejection } from "@repo/api/src/types/custom-field-list-query";
import type { ListFilterClause } from "@repo/api/src/types/list-query-expression";
import { Prisma } from "@repo/database";
import { parseFiniteNumberInput } from "@repo/lib/custom-fields/finite-number-input";
import { isPgInstantText } from "@/lib/list-compiler/list-instant";

export function rangeRejection(
  fieldType: CustomFieldType,
  clause: Extract<ListFilterClause, { operator: "isBetween" }>
): CustomFieldQueryRejection | undefined {
  const bounds = [clause.min, clause.max].filter(
    (bound) => bound !== undefined
  );
  if (bounds.length === 0) {
    return CustomFieldQueryRejection.MissingFilterValues;
  }
  if (fieldType === CustomFieldTypeValues.Number) {
    return bounds.every(
      (bound) => parseFiniteNumberInput(String(bound)) !== null
    )
      ? undefined
      : CustomFieldQueryRejection.InvalidFilterValue;
  }
  if (fieldType === CustomFieldTypeValues.Date) {
    return bounds.every((bound) => isPgInstantText(String(bound)))
      ? undefined
      : CustomFieldQueryRejection.InvalidFilterValue;
  }
  return CustomFieldQueryRejection.UnsupportedOperator;
}

export const RANGE_OUTSIDE_SQL: Partial<
  Record<
    CustomFieldType,
    (clause: Extract<ListFilterClause, { operator: "isBetween" }>) => Prisma.Sql
  >
> = {
  [CustomFieldTypeValues.Number]: (clause) =>
    outsideSql(
      Prisma.sql`v.number_value`,
      clause,
      (bound) => Prisma.sql`${parseFiniteNumberInput(String(bound))}::float8`
    ),
  [CustomFieldTypeValues.Date]: (clause) =>
    outsideSql(
      Prisma.sql`(v.date_value AT TIME ZONE 'UTC')`,
      clause,
      (bound) => Prisma.sql`${String(bound)}::timestamptz`
    ),
};

function outsideSql(
  value: Prisma.Sql,
  clause: Extract<ListFilterClause, { operator: "isBetween" }>,
  bound: (scalar: NonNullable<typeof clause.min>) => Prisma.Sql
): Prisma.Sql {
  const arms: Prisma.Sql[] = [];
  if (clause.min !== undefined) {
    arms.push(Prisma.sql`${value} < ${bound(clause.min)}`);
  }
  if (clause.max !== undefined) {
    arms.push(Prisma.sql`${value} > ${bound(clause.max)}`);
  }
  return Prisma.sql`(${Prisma.join(arms, " OR ")})`;
}
