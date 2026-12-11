import { type Mock, vi } from "vitest";

export const mocks: {
  anyNull: symbol;
  dbNull: symbol;
  withDb: Mock & { tx: Mock };
  emitTelemetryMetric: Mock;
} = {
  anyNull: Symbol("any-null"),
  dbNull: Symbol("db-null"),
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  emitTelemetryMetric: vi.fn(),
};

type SqlFragment = { sql: string; strings: string[]; values: unknown[] };

function isSqlFragment(value: unknown): value is SqlFragment {
  return (
    typeof value === "object" &&
    value !== null &&
    Array.isArray((value as SqlFragment).strings) &&
    Array.isArray((value as SqlFragment).values)
  );
}

function sqlTag(
  strings: TemplateStringsArray | readonly string[],
  ...expressions: unknown[]
): SqlFragment {
  const parts: string[] = [strings[0] ?? ""];
  const values: unknown[] = [];
  for (const [index, expression] of expressions.entries()) {
    if (isSqlFragment(expression)) {
      const merged = `${parts.pop() ?? ""}${expression.sql}${
        strings[index + 1] ?? ""
      }`;
      parts.push(merged);
      values.push(...expression.values);
    } else {
      values.push(expression);
      parts.push(strings[index + 1] ?? "");
    }
  }
  return { sql: parts.join("?"), strings: [...strings], values };
}

function sqlJoin(fragments: readonly unknown[], separator = ","): SqlFragment {
  const texts: string[] = [];
  const values: unknown[] = [];
  for (const fragment of fragments) {
    if (isSqlFragment(fragment)) {
      texts.push(fragment.sql);
      values.push(...fragment.values);
    } else {
      texts.push("?");
      values.push(fragment);
    }
  }
  return { sql: texts.join(separator), strings: texts, values };
}

export function databaseModuleMock(): {
  ArtifactType: {
    DOCUMENT: string;
    BRANCH: string;
    SESSION: string;
  };
  ArtifactSubtype: Record<string, string>;
  GitHubInstallationStatus: { ACTIVE: string };
  Prisma: {
    AnyNull: symbol;
    DbNull: symbol;
    empty: ReturnType<typeof sqlTag>;
    sql: typeof sqlTag;
    raw: (text: string) => SqlFragment;
    join: typeof sqlJoin;
    TransactionIsolationLevel: { RepeatableRead: string };
  };
  withDb: Mock & { tx: Mock };
} {
  return {
    ArtifactType: {
      DOCUMENT: "DOCUMENT",
      BRANCH: "BRANCH",
      SESSION: "SESSION",
    },
    ArtifactSubtype: {
      PRD: "PRD",
      IMPLEMENTATION_PLAN: "IMPLEMENTATION_PLAN",
      TEMPLATE: "TEMPLATE",
      FEATURE: "FEATURE",
      DOC: "DOC",
      ISSUE: "ISSUE",
    },
    GitHubInstallationStatus: {
      ACTIVE: "ACTIVE",
    },
    Prisma: {
      AnyNull: mocks.anyNull,
      DbNull: mocks.dbNull,
      empty: sqlTag([""] as const),
      sql: sqlTag,
      raw: (text: string) => sqlTag([text]),
      join: sqlJoin,
      TransactionIsolationLevel: { RepeatableRead: "RepeatableRead" },
    },
    withDb: mocks.withDb,
  };
}

export function telemetryModuleMock(): { emitTelemetryMetric: Mock } {
  return { emitTelemetryMetric: mocks.emitTelemetryMetric };
}

type SessionListReadWindow = { offset: number; limit: number };
type InstalledSessionDetailDb = {
  sessionDetail: {
    findMany: (args: {
      skip: number;
      take: number;
      omit: { state: true };
    }) => Promise<unknown[] | undefined>;
    count: () => Promise<number | undefined>;
  };
};

export const readSessionListOffsetPageMock: Mock = vi.fn(
  async (
    input: { filters?: { quality?: string } },
    window: SessionListReadWindow
  ) => {
    const read = <T>(
      run: (db: InstalledSessionDetailDb) => Promise<T>
    ): Promise<T> => mocks.withDb(run) as Promise<T>;
    const items = await read((db) =>
      db.sessionDetail.findMany({
        skip: window.offset,
        take: window.limit,
        omit: { state: true },
      })
    );
    const total = await read((db) => db.sessionDetail.count());
    const idleCount =
      input.filters?.quality === "substantive"
        ? await read((db) => db.sessionDetail.count())
        : 0;
    return { items: items ?? [], total: total ?? 0, idleCount: idleCount ?? 0 };
  }
);

export function compiledSessionListReadModuleMock(): {
  readSessionListOffsetPage: Mock;
} {
  return { readSessionListOffsetPage: readSessionListOffsetPageMock };
}
