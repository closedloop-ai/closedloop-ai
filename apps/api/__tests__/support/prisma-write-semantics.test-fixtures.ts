import { vi } from "vitest";
import { makePrismaKnownRequestError } from "@/__tests__/fixtures/prisma-errors";

const PRISMA_NOT_FOUND = "P2025";
const PRISMA_UNIQUE_VIOLATION = "P2002";

type Row = Record<string, unknown>;

export const PrismaWriteErrorCode = {
  NotFound: PRISMA_NOT_FOUND,
  UniqueViolation: PRISMA_UNIQUE_VIOLATION,
} as const;
export type PrismaWriteErrorCode =
  (typeof PrismaWriteErrorCode)[keyof typeof PrismaWriteErrorCode];

function prismaWriteError(
  code: PrismaWriteErrorCode,
  meta?: Record<string, unknown>
) {
  return makePrismaKnownRequestError(
    code,
    code === PRISMA_NOT_FOUND
      ? "An operation failed because it depends on one or more records that were required but not found."
      : "Unique constraint failed",
    meta
  );
}

/**
 * Whether a `where` clause selects `row`.
 *
 * Four shapes are modelled, and anything else THROWS rather than silently
 * failing to match. That distinction is the whole point: a predicate the double
 * cannot evaluate must fail loudly, because "matched nothing" is a legitimate
 * outcome that a broken matcher produces identically to a correct one — a test
 * asserting "the guarded update matched nothing" would pass even if the guard
 * were inverted. An earlier revision flattened EVERY nested object one level,
 * which turned a comparison object (`{ checkedAt: { lte: now } }`) into an
 * unmatchable top-level `lte` key and made exactly that assertion unfalsifiable.
 *
 *  - a compound unique named by its Prisma key
 *    (`{ clerkId_organizationId: { clerkId, organizationId } }`) — recursed into;
 *  - a comparison object (`{ checkedAt: { lte: now } }`) — evaluated;
 *  - a JSON path filter (`{ capabilities: { path: ["a", "b"], equals: x } }`)
 *    — walked into the column and evaluated (see `matchesJsonPath`);
 *  - `OR` — a disjunction over sub-`where`s.
 */
function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, value]) => {
    if (value === undefined) {
      return true;
    }
    if (key === WHERE_DISJUNCTION_KEY) {
      return (value as Row[]).some((branch) => matches(row, branch));
    }
    if (key === WHERE_CONJUNCTION_KEY) {
      return (value as Row[]).every((branch) => matches(row, branch));
    }
    if (key === WHERE_NEGATION_KEY) {
      throw new Error(
        "prisma-write-semantics double: `where.NOT` is not modelled; add it explicitly before relying on it."
      );
    }
    if (isPlainObject(value)) {
      if (Array.isArray((value as Row).path)) {
        return matchesJsonPath(key, row[key], value as Row);
      }
      const keys = Object.keys(value as Row);
      const operators = keys.filter((name) =>
        COMPARISON_OPERATORS.has(name)
      ).length;
      if (operators === keys.length && keys.length > 0) {
        return matchesComparison(row[key], value as Row);
      }
      if (operators > 0) {
        throw new Error(
          `prisma-write-semantics double: \`where.${key}\` mixes comparison operators with plain fields; model it explicitly rather than guessing.`
        );
      }
      return matches(row, value as Row);
    }
    return valuesEqual(row[key], value);
  });
}

function isPlainObject(value: unknown): boolean {
  return (
    value !== null && typeof value === "object" && !(value instanceof Date)
  );
}

function valuesEqual(left: unknown, right: unknown): boolean {
  if (left instanceof Date && right instanceof Date) {
    return left.getTime() === right.getTime();
  }
  return left === right;
}

function compareValues(left: unknown, right: unknown): number {
  const a = left instanceof Date ? left.getTime() : left;
  const b = right instanceof Date ? right.getTime() : right;
  if ((a as number) < (b as number)) {
    return -1;
  }
  return (a as number) > (b as number) ? 1 : 0;
}

function matchesComparison(actual: unknown, comparison: Row): boolean {
  return Object.entries(comparison).every(([operator, operand]) => {
    if (operator === "equals") {
      return valuesEqual(actual, operand);
    }
    if (operator === "not") {
      return !valuesEqual(actual, operand);
    }
    if (operator === "in") {
      return (operand as unknown[]).some((entry) => valuesEqual(actual, entry));
    }
    if (operator === "notIn") {
      return !(operand as unknown[]).some((entry) =>
        valuesEqual(actual, entry)
      );
    }
    if (actual === null || actual === undefined) {
      return false;
    }
    const ordering = compareValues(actual, operand);
    if (operator === "lt") {
      return ordering < 0;
    }
    if (operator === "lte") {
      return ordering <= 0;
    }
    if (operator === "gt") {
      return ordering > 0;
    }
    return ordering >= 0;
  });
}

function project(row: Row, select?: Row): Row {
  if (!select) {
    return { ...row };
  }
  const picked: Row = {};
  for (const [key, wanted] of Object.entries(select)) {
    if (wanted === true) {
      picked[key] = row[key];
    }
  }
  return picked;
}

export type RecordedWrite = {
  method:
    | "create"
    | "update"
    | "upsert"
    | "updateMany"
    | "updateManyAndReturn"
    | "createMany";
  args: Row;

  selected: string[] | null;
};

export type FakeDelegate = {
  create: ReturnType<typeof vi.fn>;
  createMany: ReturnType<typeof vi.fn>;
  deleteMany: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
  upsert: ReturnType<typeof vi.fn>;
  updateMany: ReturnType<typeof vi.fn>;
  updateManyAndReturn: ReturnType<typeof vi.fn>;
  findUnique: ReturnType<typeof vi.fn>;
  findFirst: ReturnType<typeof vi.fn>;
  findMany: ReturnType<typeof vi.fn>;
  rows: Row[];
  writes: RecordedWrite[];
};

function selectedColumns(args: Row): string[] | null {
  const select = args.select as Row | undefined;
  if (!select) {
    return null;
  }
  return Object.keys(select).sort();
}

export function createFakeDelegate(
  rows: Row[] = [],
  uniqueKeys: readonly (readonly string[])[] = [["id"]],
  createDefaults: () => Row = () => ({})
): FakeDelegate {
  const writes: RecordedWrite[] = [];

  const collisionKey = (candidate: Row): readonly string[] | null => {
    for (const row of rows) {
      const key = uniqueKeys.find(
        (columns) =>
          columns.every((column) => candidate[column] !== undefined) &&
          columns.every((column) => row[column] === candidate[column])
      );
      if (key) {
        return key;
      }
    }
    return null;
  };

  const delegate: FakeDelegate = {
    rows,
    writes,
    findUnique: vi.fn(({ where, select }: Row) => {
      const row = rows.find((candidate) => matches(candidate, where as Row));
      return Promise.resolve(row ? project(row, select as Row) : null);
    }),
    findFirst: vi.fn(({ where, select }: Row) => {
      const row = rows.find((candidate) => matches(candidate, where as Row));
      return Promise.resolve(row ? project(row, select as Row) : null);
    }),
    findMany: vi.fn(({ where, select }: Row = {}) => {
      const found = where
        ? rows.filter((candidate) => matches(candidate, where as Row))
        : rows;
      return Promise.resolve(found.map((row) => project(row, select as Row)));
    }),
    create: vi.fn((args: Row) => {
      const data = { ...createDefaults(), ...(args.data as Row) };
      writes.push({ method: "create", args, selected: selectedColumns(args) });
      const conflict = collisionKey(data);
      if (conflict) {
        return Promise.reject(
          prismaWriteError(PrismaWriteErrorCode.UniqueViolation, {
            target: [...conflict],
          })
        );
      }
      rows.push(data);
      return Promise.resolve(project(data, args.select as Row));
    }),

    createMany: vi.fn((args: Row) => {
      writes.push({
        method: "createMany",
        args,
        selected: selectedColumns(args),
      });
      const data = Array.isArray(args.data)
        ? (args.data as Row[])
        : [args.data as Row];
      let created = 0;
      for (const candidate of data) {
        const conflict = collisionKey(candidate);
        if (conflict) {
          if (args.skipDuplicates) {
            continue;
          }
          return Promise.reject(
            prismaWriteError(PrismaWriteErrorCode.UniqueViolation, {
              target: [...conflict],
            })
          );
        }
        rows.push({ ...candidate });
        created++;
      }
      return Promise.resolve({ count: created });
    }),
    update: vi.fn((args: Row) => {
      writes.push({ method: "update", args, selected: selectedColumns(args) });
      const row = rows.find((candidate) =>
        matches(candidate, args.where as Row)
      );
      if (!row) {
        return Promise.reject(prismaWriteError(PrismaWriteErrorCode.NotFound));
      }
      Object.assign(row, args.data as Row);
      return Promise.resolve(project(row, args.select as Row));
    }),

    deleteMany: vi.fn((args: Row = {}) => {
      const where = args.where as Row | undefined;
      const doomed = where
        ? rows.filter((candidate) => matches(candidate, where))
        : [...rows];
      for (const row of doomed) {
        rows.splice(rows.indexOf(row), 1);
      }
      return Promise.resolve({ count: doomed.length });
    }),
    updateMany: vi.fn((args: Row) => {
      writes.push({
        method: "updateMany",
        args,
        selected: selectedColumns(args),
      });
      const found = rows.filter((candidate) =>
        matches(candidate, args.where as Row)
      );
      for (const row of found) {
        Object.assign(row, args.data as Row);
      }
      return Promise.resolve({ count: found.length });
    }),

    updateManyAndReturn: vi.fn((args: Row) => {
      writes.push({
        method: "updateManyAndReturn",
        args,
        selected: selectedColumns(args),
      });
      const found = rows.filter((candidate) =>
        matches(candidate, args.where as Row)
      );
      for (const row of found) {
        Object.assign(row, args.data as Row);
      }
      return Promise.resolve(
        found.map((row) => project(row, args.select as Row))
      );
    }),
    upsert: vi.fn((args: Row) => {
      writes.push({ method: "upsert", args, selected: selectedColumns(args) });
      const row = rows.find((candidate) =>
        matches(candidate, args.where as Row)
      );
      if (row) {
        Object.assign(row, args.update as Row);
        return Promise.resolve(project(row, args.select as Row));
      }
      const created = { ...(args.create as Row) };
      rows.push(created);
      return Promise.resolve(project(created, args.select as Row));
    }),
  };

  return delegate;
}

export const PrimaryKeyColumn = {
  Artifact: "id",
  ArtifactLink: "id",
  BranchDetail: "artifactId",
  Comment: "id",
  ComputeTarget: "id",
  DocumentDetail: "artifactId",
  DocumentVersion: "id",
  FavoriteProject: "id",
  GitHubAccessCapability: "id",
  GitHubCommentProjection: "commentId",
  GitHubCommentThreadProjection: "threadId",
  GoogleIntegration: "id",
  LinearIntegration: "id",
  OAuthRateLimit: "id",
  Organization: "id",
  Project: "id",
  PullRequestDetail: "id",
  SlackIntegration: "id",
  TagArtifact: "id",
  TagProject: "id",
  TeamMember: "id",
  User: "id",
} as const;
export type PrimaryKeyColumn =
  (typeof PrimaryKeyColumn)[keyof typeof PrimaryKeyColumn];

const WHERE_DISJUNCTION_KEY = "OR";
const WHERE_CONJUNCTION_KEY = "AND";
const WHERE_NEGATION_KEY = "NOT";

export function matchesPrismaWhere(row: Row, where: Row): boolean {
  return matches(row, where);
}

const COMPARISON_OPERATORS = new Set([
  "equals",
  "not",
  "in",
  "notIn",
  "lt",
  "lte",
  "gt",
  "gte",
]);

const JSON_PATH_OPERATORS = new Set(["equals", "array_contains"]);

/**
 * A Prisma JSON path filter on `column`, as Prisma 7.10.1 compiles it for
 * PostgreSQL: `equals` is `column #> path = operand`, and `array_contains` is
 * `column #> path @> operand AND jsonb_typeof(column #> path) = 'array'`, so
 * it matches only an array holding every given element (a scalar operand is
 * one element). Scalar operands only; any other operator or operand throws.
 */
function matchesJsonPath(
  column: string,
  actual: unknown,
  filter: Row
): boolean {
  const { path, ...operators } = filter;
  const entries = Object.entries(operators);
  const unsupported = entries.find(
    ([operator, operand]) => !isModelledJsonPathFilter(operator, operand)
  );
  if (entries.length === 0 || unsupported) {
    throw new Error(
      `prisma-write-semantics double: \`where.${column}\` JSON path filter \`${unsupported?.[0] ?? "(none)"}\` is not modelled (operator or operand); add it explicitly before relying on it.`
    );
  }
  const target = (path as string[]).reduce<unknown>(
    (node, step) => (isPlainObject(node) ? (node as Row)[step] : undefined),
    actual
  );
  return entries.every(([operator, operand]) => {
    if (operator === "equals") {
      return target === operand;
    }
    return (
      Array.isArray(target) &&
      [operand].flat().every((entry) => target.includes(entry))
    );
  });
}

function isModelledJsonPathFilter(operator: string, operand: unknown): boolean {
  if (operator === "array_contains" && Array.isArray(operand)) {
    return operand.every(isJsonScalar);
  }
  return JSON_PATH_OPERATORS.has(operator) && isJsonScalar(operand);
}

function isJsonScalar(value: unknown): boolean {
  return (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  );
}
