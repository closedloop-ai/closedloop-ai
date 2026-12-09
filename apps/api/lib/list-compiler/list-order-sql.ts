import {
  ListQueryRefusal,
  type ListQueryRefused,
  ListSortDirection,
  type ListSortRule,
} from "@repo/api/src/types/list-query-expression";
import {
  LIST_QUERY_TEXT_COLLATION,
  type ListQueryTextOrdering,
} from "@repo/api/src/types/list-query-ordering-semantics";
import { Prisma } from "@repo/database";
import {
  type ListDefinition,
  type ListSortComponent,
  ListSqlType,
  listField,
} from "./list-definition";

export type ListCursorValue = string | number | null;

export type ListOrderKey = {
  compareSql: Prisma.Sql;

  selectSql: Prisma.Sql;
  type: ListSqlType;
  nullable: boolean;
  nullsFirst?: boolean;
  direction: ListSortDirection;
};

export type ListOrderResolution =
  | { ok: true; keys: ListOrderKey[]; joins: Prisma.Sql[] }
  | { ok: false; refused: ListQueryRefused };

export function resolveListOrder(
  definition: ListDefinition,
  sorts: readonly ListSortRule[] | undefined
): ListOrderResolution {
  const requested = sorts && sorts.length > 0 ? sorts : definition.defaultSorts;
  const named = new Set(requested.map((rule) => rule.field));
  const rules = [
    ...requested,
    ...definition.trailingSorts.filter((rule) => !named.has(rule.field)),
  ];
  const keys: ListOrderKey[] = [];
  const joins: Prisma.Sql[] = [];
  for (const rule of rules) {
    const field = listField(definition, rule.field);
    if (!field?.sort) {
      return {
        ok: false,
        refused: {
          code: ListQueryRefusal.UnsupportedField,
          details: { field: rule.field },
        },
      };
    }
    if (field.joinSql) {
      joins.push(field.joinSql);
    }
    for (const component of field.sort) {
      keys.push(orderKey(component, rule.direction));
    }
  }
  const { tiebreak } = definition;
  keys.push({
    compareSql: tiebreak.sql,
    selectSql: tiebreak.sql,
    type: tiebreak.type,
    nullable: false,
    direction: tiebreak.direction,
  });
  return { ok: true, keys, joins };
}

/**
 * ORDER BY over the keys. Nullable keys sort empty values last by default.
 */
export function listOrderBySql(keys: readonly ListOrderKey[]): Prisma.Sql {
  const terms = keys.flatMap((key) => {
    const value = Prisma.sql`${key.compareSql} ${directionSql(key.direction)}`;
    return key.nullable
      ? [Prisma.sql`(${key.compareSql} IS NULL) ${nullOrderSql(key)}`, value]
      : [value];
  });
  return Prisma.join(terms, ", ");
}

export function listKeySelectSql(keys: readonly ListOrderKey[]): Prisma.Sql {
  return Prisma.join(
    keys.map(
      (key, index) => Prisma.sql`${key.selectSql} AS ${keyAlias(index)}`
    ),
    ", "
  );
}

export function keyAlias(index: number): Prisma.Sql {
  return Prisma.raw(keyAliasName(index));
}

/**
 * The predicate admitting only rows strictly after the cursor's key tuple.
 *
 * When every key runs one direction and none is nullable this is a row-value
 * comparison, which a B-tree on those columns serves. Otherwise it is the
 * expanded lexicographic OR-chain, where a nullable key contributes two
 * components — its is-null flag, then its value — using the key's configured
 * null order. Text keys compare under the same COLLATE as the ORDER BY, or
 * the predicate and the order would disagree at a page boundary.
 */
export function listKeysetPredicateSql(
  keys: readonly ListOrderKey[],
  after: readonly ListCursorValue[]
): Prisma.Sql {
  if (isRowValueEligible(keys)) {
    const operator = keys[0]?.direction === ListSortDirection.Asc ? ">" : "<";
    const left = Prisma.join(keys.map((key) => key.compareSql));
    const right = Prisma.join(
      keys.map((key, index) => boundValue(after[index] ?? null, key.type))
    );
    return Prisma.sql`(${left}) ${Prisma.raw(operator)} (${right})`;
  }
  const atoms = keys.flatMap((key, index) =>
    keysetAtoms(key, after[index] ?? null)
  );
  const arms: Prisma.Sql[] = [];
  for (const [index, atom] of atoms.entries()) {
    if (atom.after === null) {
      continue;
    }
    const equalities = atoms.slice(0, index).map((prior) => prior.equal);
    arms.push(
      Prisma.sql`(${Prisma.join([...equalities, atom.after], " AND ")})`
    );
  }
  if (arms.length === 0) {
    return Prisma.sql`FALSE`;
  }
  return Prisma.sql`(${Prisma.join(arms, " OR ")})`;
}

export function collatedTextSql(
  expression: Prisma.Sql,
  ordering: ListQueryTextOrdering
): Prisma.Sql {
  return Prisma.sql`normalize(${expression}, NFC) ${Prisma.raw(
    `COLLATE "${LIST_QUERY_TEXT_COLLATION[ordering]}"`
  )}`;
}

export function directionSql(direction: ListSortDirection): Prisma.Sql {
  return direction === ListSortDirection.Asc
    ? Prisma.raw("ASC")
    : Prisma.raw("DESC");
}

export function boundValue(
  value: ListCursorValue,
  type: ListSqlType
): Prisma.Sql {
  return Prisma.sql`${value}::${Prisma.raw(SQL_CAST[type])}`;
}

const SQL_CAST: Readonly<Record<ListSqlType, string>> = {
  [ListSqlType.Text]: "text",
  [ListSqlType.Int]: "int",
  [ListSqlType.Float]: "float8",
  [ListSqlType.Timestamp]: "timestamp(3)",
  [ListSqlType.Uuid]: "uuid",
};

function orderKey(
  component: ListSortComponent,
  ruleDirection: ListSortDirection
): ListOrderKey {
  const direction = component.inverted
    ? opposite(ruleDirection)
    : ruleDirection;
  if (component.ordering.kind === "text") {
    return {
      compareSql: collatedTextSql(
        component.valueSql,
        component.ordering.ordering
      ),
      selectSql: Prisma.sql`normalize(${component.valueSql}, NFC)`,
      type: component.type,
      nullable: component.nullable,
      direction,
    };
  }
  return {
    compareSql: component.valueSql,
    selectSql: component.valueSql,
    type: component.type,
    nullable: component.nullable,
    direction,
  };
}

function opposite(direction: ListSortDirection): ListSortDirection {
  return direction === ListSortDirection.Asc
    ? ListSortDirection.Desc
    : ListSortDirection.Asc;
}

function isRowValueEligible(keys: readonly ListOrderKey[]): boolean {
  const first = keys[0];
  return (
    first !== undefined &&
    keys.every((key) => !key.nullable && key.direction === first.direction)
  );
}

type KeysetAtom = { equal: Prisma.Sql; after: Prisma.Sql | null };

function keysetAtoms(key: ListOrderKey, value: ListCursorValue): KeysetAtom[] {
  const valueAtom = (bound: ListCursorValue): KeysetAtom => {
    const cursor = boundValue(bound, key.type);
    const operator = key.direction === ListSortDirection.Asc ? ">" : "<";
    return {
      equal: Prisma.sql`${key.compareSql} = ${cursor}`,
      after: Prisma.sql`${key.compareSql} ${Prisma.raw(operator)} ${cursor}`,
    };
  };
  if (!key.nullable) {
    return [valueAtom(value)];
  }
  const isNull = Prisma.sql`${key.compareSql} IS NULL`;
  const isNotNull = Prisma.sql`${key.compareSql} IS NOT NULL`;
  if (value === null) {
    return [{ equal: isNull, after: key.nullsFirst ? isNotNull : null }];
  }
  return [
    { equal: isNotNull, after: key.nullsFirst ? null : isNull },
    valueAtom(value),
  ];
}

function nullOrderSql(key: ListOrderKey): Prisma.Sql {
  return directionSql(
    key.nullsFirst ? ListSortDirection.Desc : ListSortDirection.Asc
  );
}

export function keyAliasName(index: number): string {
  return `k${index}`;
}
