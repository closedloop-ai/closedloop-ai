import { type Mock, vi } from "vitest";

export type Row = Record<string, unknown>;
type SelectClause = Record<string, boolean>;
type WhereClause = Record<string, unknown>;

export type ModelDouble = {
  rows: Row[];
  findUnique: Mock<(args: unknown) => Promise<Row | null>>;
  findFirst: Mock<(args: unknown) => Promise<Row | null>>;
  findMany: Mock<(args: unknown) => Promise<Row[]>>;
  update: Mock<(args: unknown) => Promise<Row>>;
  updateMany: Mock<(args: unknown) => Promise<{ count: number }>>;
  deleteMany: Mock<(args: unknown) => Promise<{ count: number }>>;
  delete: Mock<(args: unknown) => Promise<Row>>;
  returnedColumns: string[][];
};

export function createModelDouble(rows: Row[]): ModelDouble {
  const returnedColumns: string[][] = [];

  const read = (args: unknown): Row[] => {
    const { where, select, take, skip } = readArgs(args);
    const offset = skip ?? 0;
    const all = rows.filter((row) => matchesWhere(row, where)).slice(offset);
    const matches = take === undefined ? all : all.slice(0, take);
    return matches.map((row) => {
      const out = project(row, select);
      returnedColumns.push(Object.keys(out));
      return out;
    });
  };

  const write = (args: unknown) => {
    const { where, data } = writeArgs(args);
    const matches = rows.filter((row) => matchesWhere(row, where));
    for (const row of matches) {
      Object.assign(row, data);
    }
    return matches;
  };

  const writeAndProject = (args: unknown) => {
    const [updated] = write(args);
    if (!updated) {
      throw new Error("P2025: record not found");
    }
    const { select } = writeArgs(args);
    const out = project(updated, select);
    returnedColumns.push(Object.keys(out));
    return Promise.resolve(out);
  };

  const double: ModelDouble = {
    rows,
    returnedColumns,
    findUnique: vi.fn((args: unknown) =>
      Promise.resolve(read(args)[0] ?? null)
    ),
    findFirst: vi.fn((args: unknown) => Promise.resolve(read(args)[0] ?? null)),
    findMany: vi.fn((args: unknown) => Promise.resolve(read(args))),
    update: vi.fn((args: unknown) => writeAndProject(args)),
    updateMany: vi.fn((args: unknown) =>
      Promise.resolve({ count: write(args).length })
    ),
    deleteMany: vi.fn((args: unknown) => {
      const { where } = writeArgs({ ...(args as object), data: {} });
      const kept = rows.filter((row) => !matchesWhere(row, where));
      const removed = rows.length - kept.length;
      rows.splice(0, rows.length, ...kept);
      return Promise.resolve({ count: removed });
    }),
    delete: vi.fn((args: unknown) => {
      const { where } = writeArgs({ ...(args as object), data: {} });
      const index = rows.findIndex((row) => matchesWhere(row, where));
      if (index === -1) {
        throw new Error("P2025: record not found");
      }
      const [removed] = rows.splice(index, 1);
      return Promise.resolve(removed);
    }),
  };
  return double;
}

function readArgs(args: unknown): {
  where: WhereClause;
  select: SelectClause | undefined;
  take: number | undefined;
  skip: number | undefined;
} {
  const record = asRecord(args, "read args");
  for (const key of Object.keys(record)) {
    if (!READ_ARG_KEYS.has(key)) {
      throw new Error(
        `read-narrowing-projection double cannot model the read argument "${key}"`
      );
    }
  }
  if ("include" in record) {
    throw new Error(
      "read-narrowing-projection double cannot model `include`; use a read that selects scalars"
    );
  }
  return {
    where: asRecord(record.where ?? {}, "where"),
    select: record.select as SelectClause | undefined,
    take: record.take as number | undefined,
    skip: record.skip as number | undefined,
  };
}

function writeArgs(args: unknown): {
  where: WhereClause;
  data: Row;
  select: SelectClause | undefined;
} {
  const record = asRecord(args, "write args");
  return {
    where: asRecord(record.where ?? {}, "where"),
    data: asRecord(record.data ?? {}, "data"),
    select: record.select as SelectClause | undefined,
  };
}

function project(row: Row, select: SelectClause | undefined): Row {
  if (!select) {
    return { ...row };
  }
  const out: Row = {};
  for (const [column, wanted] of Object.entries(select)) {
    if (typeof wanted !== "boolean") {
      throw new Error(
        `read-narrowing-projection double cannot model the nested select on "${column}"`
      );
    }
    if (!wanted) {
      continue;
    }
    if (!(column in row)) {
      throw new Error(
        `fixture row has no column "${column}" but the query selected it`
      );
    }
    out[column] = row[column];
  }
  return out;
}

function matchesWhere(row: Row, where: WhereClause): boolean {
  return Object.entries(where).every(([column, expected]) => {
    if (column === "AND") {
      return (expected as WhereClause[]).every((clause) =>
        matchesWhere(row, clause)
      );
    }
    if (column === "OR") {
      return (expected as WhereClause[]).some((clause) =>
        matchesWhere(row, clause)
      );
    }
    if (expected !== null && typeof expected === "object") {
      const operators = expected as Record<string, unknown>;
      const keys = Object.keys(operators);
      if (keys.length === 1 && keys[0] === "in") {
        return (operators.in as unknown[]).includes(row[column]);
      }
      if (keys.length === 1 && keys[0] === "notIn") {
        return !(operators.notIn as unknown[]).includes(row[column]);
      }
      if (keys.length === 1 && keys[0] === "not") {
        return row[column] !== operators.not;
      }
      if (keys.length === 1 && COMPARISONS.has(keys[0] as string)) {
        return compare(
          keys[0] as string,
          row[column],
          operators[keys[0] as string]
        );
      }
      if (!(column in row) && isModeledCompoundUniqueKey(column, keys)) {
        const missing = keys.filter((key) => !(key in row));
        if (missing.length > 0) {
          throw new Error(
            `read-narrowing-projection double cannot model the compound-unique key "${column}": the fixture row has no ${JSON.stringify(missing)}`
          );
        }
        return matchesWhere(row, operators);
      }
      const related = row[column];
      const explicitIs = keys.length === 1 && keys[0] === "is";
      const isRelationFilter =
        explicitIs || keys.every((key) => !OPERATOR_KEYS.has(key));
      if (isRelationFilter) {
        if (explicitIs && operators.is === null && related === null) {
          return true;
        }
        if (
          explicitIs &&
          operators.is === null &&
          isEmbeddedRelatedRow(related)
        ) {
          return false;
        }
        if (!isEmbeddedRelatedRow(related)) {
          throw new Error(
            `read-narrowing-projection double cannot model the relation filter on "${column}": the fixture row embeds no "${column}". Embed the related row so the predicate is actually applied — matching this row's own columns instead would let a relation-scoped read pass with its scope never applied.`
          );
        }
        const nested = explicitIs ? operators.is : operators;
        return matchesWhere(
          related as Row,
          asRecord(nested, `relation filter on "${column}"`)
        );
      }
      throw new Error(
        `read-narrowing-projection double cannot model the operator ${JSON.stringify(expected)} on "${column}"`
      );
    }
    return row[column] === expected;
  });
}

function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(
      `read-narrowing-projection double expected an object for ${label}`
    );
  }
  return value as Record<string, unknown>;
}

const COMPARISONS = new Set(["lt", "lte", "gt", "gte"]);

function compare(
  operator: string,
  actual: unknown,
  expected: unknown
): boolean {
  const left = toOrdinal(actual);
  const right = toOrdinal(expected);
  if (operator === "lt") {
    return left < right;
  }
  if (operator === "lte") {
    return left <= right;
  }
  if (operator === "gt") {
    return left > right;
  }
  return left >= right;
}

function toOrdinal(value: unknown): number {
  if (value instanceof Date) {
    return value.getTime();
  }
  if (typeof value === "number") {
    return value;
  }
  throw new Error(
    `read-narrowing-projection double cannot order ${JSON.stringify(value)}`
  );
}

const READ_ARG_KEYS = new Set([
  "where",
  "select",
  "orderBy",
  "take",
  "skip",
  "include",
]);

const OPERATOR_KEYS = new Set([
  "equals",
  "not",
  "in",
  "notIn",
  "lt",
  "lte",
  "gt",
  "gte",
  "contains",
  "startsWith",
  "endsWith",
  "search",
  "mode",
  "some",
  "every",
  "none",
  "isNot",
  "path",
  "string_contains",
  "string_starts_with",
  "string_ends_with",
  "array_contains",
  "array_starts_with",
  "array_ends_with",
]);

function isEmbeddedRelatedRow(value: unknown): boolean {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    !(value instanceof Date)
  );
}

function isModeledCompoundUniqueKey(column: string, keys: string[]): boolean {
  const parts = column.split("_");
  return (
    parts.length > 1 &&
    parts.length === keys.length &&
    parts.every((part) => keys.includes(part))
  );
}
