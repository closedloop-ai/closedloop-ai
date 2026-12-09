import { type Mock, vi } from "vitest";

export type StoreRow = Record<string, unknown>;

type WhereClause = Record<string, unknown>;

export function createInstallationDelegate(seed: StoreRow[] = []) {
  const rows: StoreRow[] = seed.map((row) => ({ ...row }));
  let generatedIds = 0;

  return {
    rows,
    rowById: (id: string) => rows.find((row) => row.id === id),
    upsert: vi.fn(
      ({
        where,
        create,
        update,
      }: {
        where: WhereClause;
        create: StoreRow;
        update: StoreRow;
      }) => {
        const existing = rows.find((row) => matchesWhere(row, where));
        if (existing) {
          Object.assign(existing, definedEntries(update));
          return Promise.resolve({ ...existing });
        }
        generatedIds += 1;
        const created = {
          id: `generated-installation-${generatedIds}`,
          ...definedEntries(create),
        };
        rows.push(created);
        return Promise.resolve({ ...created });
      }
    ),
    update: vi.fn(({ where, data }: { where: WhereClause; data: StoreRow }) => {
      const existing = rows.find((row) => matchesWhere(row, where));
      if (!existing) {
        return Promise.reject(
          new Error(
            `No GitHubInstallation matches ${JSON.stringify(where)} (Prisma P2025)`
          )
        );
      }
      Object.assign(existing, definedEntries(data));
      return Promise.resolve({ ...existing });
    }),
    findFirst: vi.fn(
      ({ where, select }: { where: WhereClause; select?: StoreRow }) => {
        const found = rows.find((row) => matchesWhere(row, where));
        return Promise.resolve(found ? projectRow(found, select) : null);
      }
    ),
  };
}

export function createInstallationRepositoryDelegate(seed: StoreRow[] = []) {
  const rows: StoreRow[] = seed.map((row) => ({ ...row }));

  return {
    rows,
    rowByGithubRepoId: (installationId: string, githubRepoId: string) =>
      rows.find(
        (row) =>
          row.installationId === installationId &&
          row.githubRepoId === githubRepoId
      ),
    findMany: vi.fn(
      ({ where, select }: { where: WhereClause; select?: StoreRow }) =>
        Promise.resolve(
          rows
            .filter((row) => matchesWhere(row, where))
            .map((row) => projectRow(row, select))
        )
    ),
    updateMany: vi.fn(
      ({ where, data }: { where: WhereClause; data: StoreRow }) => {
        const matched = rows.filter((row) => matchesWhere(row, where));
        for (const row of matched) {
          Object.assign(row, definedEntries(data));
        }
        return Promise.resolve({ count: matched.length });
      }
    ),
    upsert: vi.fn(() =>
      Promise.reject(
        new Error(
          "ISS-4618: repositories are written by one set-based $executeRaw, never a per-row ORM upsert"
        )
      )
    ),
  };
}

export function createBulkUpsertExecuteRaw(
  installationId: string,
  rows: StoreRow[]
): Mock<(statement: unknown) => Promise<number>> {
  let generatedIds = 0;

  return vi.fn((statement: unknown) => {
    let written = 0;
    for (const incoming of readBulkUpsertRows(installationId, statement)) {
      const existing = rows.find(
        (row) =>
          row.installationId === installationId &&
          row.githubRepoId === incoming.githubRepoId
      );
      if (existing) {
        Object.assign(existing, incoming, { removedAt: null });
        written += 1;
        continue;
      }
      generatedIds += 1;
      rows.push({
        id: `generated-repo-${generatedIds}`,
        installationId,
        removedAt: null,
        ...incoming,
      });
      written += 1;
    }
    return Promise.resolve(written);
  });
}

const BULK_UPSERT_ROW_BINDS = 19;
const BULK_UPSERT_INSTALLATION_ID_BIND = 1;
const BULK_UPSERT_GITHUB_REPO_ID_BIND = 2;
const BULK_UPSERT_FULL_NAME_BIND = 3;
const BULK_UPSERT_NAME_BIND = 4;
const BULK_UPSERT_OWNER_BIND = 5;
const BULK_UPSERT_PRIVATE_BIND = 6;
const BULK_UPSERT_OBSERVED_AT_BIND = 17;

function readBulkUpsertRows(
  installationId: string,
  statement: unknown
): StoreRow[] {
  const joined = readSqlValues(statement)[0];
  const rowFragments = readSqlValues(joined);
  if (rowFragments.length === 0) {
    throw new Error("Fixture delegate: bulk upsert carried no VALUES tuples");
  }
  return rowFragments.map((fragment) =>
    readBulkUpsertRow(installationId, readSqlValues(fragment))
  );
}

function readBulkUpsertRow(installationId: string, binds: unknown[]): StoreRow {
  if (binds.length !== BULK_UPSERT_ROW_BINDS) {
    throw new Error(
      `Fixture delegate: bulk-upsert tuple has ${binds.length} binds, expected ${BULK_UPSERT_ROW_BINDS}; update createBulkUpsertExecuteRaw alongside the statement`
    );
  }
  if (binds[BULK_UPSERT_INSTALLATION_ID_BIND] !== installationId) {
    throw new Error(
      `Fixture delegate: bulk-upsert tuple targets installation ${String(binds[BULK_UPSERT_INSTALLATION_ID_BIND])}, expected ${installationId}`
    );
  }
  if (binds[BULK_UPSERT_OBSERVED_AT_BIND] != null) {
    throw new Error(
      "Fixture delegate: the bulk-upsert stand-in models only authority-free rows; assert authority precedence in the real-Postgres integration test"
    );
  }
  return {
    githubRepoId: binds[BULK_UPSERT_GITHUB_REPO_ID_BIND],
    fullName: binds[BULK_UPSERT_FULL_NAME_BIND],
    name: binds[BULK_UPSERT_NAME_BIND],
    owner: binds[BULK_UPSERT_OWNER_BIND],
    private: binds[BULK_UPSERT_PRIVATE_BIND],
  };
}

function readSqlValues(node: unknown): unknown[] {
  if (!(node && typeof node === "object")) {
    throw new Error("Fixture delegate: bulk upsert expects a Prisma.Sql");
  }
  const values = Reflect.get(node, "values");
  if (!Array.isArray(values)) {
    throw new Error("Fixture delegate: bulk upsert expects a Prisma.Sql");
  }
  return values;
}

export const PREVIOUSLY_REMOVED_AT = new Date("2026-01-01T00:00:00.000Z");

export function createSyncRepositoryFixture(installationId: string): {
  repositories: ReturnType<typeof createInstallationRepositoryDelegate>;
  executeRaw: Mock<(statement: unknown) => Promise<number>>;
} {
  const repositories = createInstallationRepositoryDelegate([
    {
      id: "repo-rec-1",
      installationId,
      githubRepoId: "r-1",
      fullName: "org/repo1",
      removedAt: null,
    },
    {
      id: "repo-rec-stale",
      installationId,
      githubRepoId: "stale-1",
      fullName: "org/stale",
      removedAt: null,
    },
    {
      id: "repo-rec-gone",
      installationId,
      githubRepoId: "gone-1",
      fullName: "org/gone",
      removedAt: PREVIOUSLY_REMOVED_AT,
    },
    {
      id: "repo-rec-other",
      installationId: "other-install",
      githubRepoId: "o-1",
      fullName: "other/repo",
      removedAt: null,
    },
  ]);

  return {
    repositories,
    executeRaw: createBulkUpsertExecuteRaw(installationId, repositories.rows),
  };
}

function matchesWhere(row: StoreRow, where: WhereClause): boolean {
  return Object.entries(where).every(([key, expected]) =>
    matchesWhereEntry(row, key, expected)
  );
}

function matchesWhereEntry(
  row: StoreRow,
  key: string,
  expected: unknown
): boolean {
  if (key === LOGICAL_OR) {
    return requireClauseList(key, expected).some((clause) =>
      matchesWhere(row, clause)
    );
  }
  if (key === LOGICAL_AND) {
    return requireClauseList(key, expected).every((clause) =>
      matchesWhere(row, clause)
    );
  }
  if (key === LOGICAL_NOT) {
    return !matchesWhere(row, requireClauseObject(expected));
  }
  return matchesFilter(row[key], expected);
}

function requireClauseList(key: string, expected: unknown): WhereClause[] {
  if (!Array.isArray(expected)) {
    throw new Error(
      `Fixture delegate: ${key} must be an array of where clauses, received ${JSON.stringify(expected)}`
    );
  }
  return expected as WhereClause[];
}

function requireClauseObject(expected: unknown): WhereClause {
  if (Array.isArray(expected) || !(expected && typeof expected === "object")) {
    throw new Error(
      `Fixture delegate: list-form NOT is not modelled; pass a single where clause, received ${JSON.stringify(expected)}`
    );
  }
  return expected as WhereClause;
}

function matchesFilter(actual: unknown, expected: unknown): boolean {
  if (expected && typeof expected === "object" && !(expected instanceof Date)) {
    const filter = expected as Record<string, unknown>;
    if ("in" in filter) {
      return (filter.in as unknown[]).includes(actual);
    }
    if ("notIn" in filter) {
      return !(filter.notIn as unknown[]).includes(actual);
    }
    if ("not" in filter) {
      return !sameScalar(actual, filter.not);
    }
    if (actual === null || actual === undefined) {
      return false;
    }
    return Object.entries(filter).every(([nestedKey, nestedExpected]) =>
      matchesFilter(
        (actual as Record<string, unknown>)[nestedKey],
        nestedExpected
      )
    );
  }
  return sameScalar(actual, expected);
}

function sameScalar(actual: unknown, expected: unknown): boolean {
  return (actual ?? null) === (expected ?? null);
}

function projectRow(row: StoreRow, select?: StoreRow): StoreRow {
  if (!select) {
    return { ...row };
  }
  const projected: StoreRow = {};
  for (const key of Object.keys(select)) {
    projected[key] = row[key] ?? null;
  }
  return projected;
}

const LOGICAL_OR = "OR";
const LOGICAL_AND = "AND";
const LOGICAL_NOT = "NOT";

function definedEntries(data: StoreRow): StoreRow {
  return Object.fromEntries(
    Object.entries(data).filter(([, value]) => value !== undefined)
  );
}
