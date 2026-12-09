type Row = Record<string, unknown>;

export type TwinSweepStore = {
  versions: Row[];
  components: Row[];
  usages: Row[];
  invocations: Row[];
  definitionVersions: Row[];
  writerLockedOrgs: string[];
};

const TRY_LOCK_RE = /pg_try_advisory_xact_lock/;

const LIKE_ESCAPE_RE = /\\([%_\\])/g;

export function createTwinSweepDbFake(store: TwinSweepStore) {
  const findFirst = (rows: () => Row[]) => ({
    findFirst: ({ where }: { where: Row }) =>
      Promise.resolve(rows().find((row) => matches(row, where)) ?? null),
  });
  return {
    $queryRaw: (
      sql: { values: unknown[] } | TemplateStringsArray,
      ...params: unknown[]
    ) => {
      if (!isSqlObject(sql)) {
        if (!TRY_LOCK_RE.test(sql.join(" "))) {
          throw new Error(`unmodelled raw query: ${sql.join("?")}`);
        }
        const organizationId = String(params[1]);
        return Promise.resolve([
          { acquired: !store.writerLockedOrgs.includes(organizationId) },
        ]);
      }
      const [kinds, cursor] = sql.values as [string[], string];
      const limit = Number(sql.values.at(-1));
      const organizationId = sql.values.length === 4 ? sql.values[2] : null;
      const page = store.versions
        .filter(
          (row) =>
            kinds.includes(String(row.componentKind)) &&
            (organizationId === null ||
              row.organizationId === organizationId) &&
            String(row.id) > cursor &&
            store.versions.some(
              (sibling) => sibling.id !== row.id && sameFamily(sibling, row)
            )
        )
        .sort((a, b) => String(a.id).localeCompare(String(b.id)))
        .slice(0, limit);
      return Promise.resolve(page.map((row) => ({ ...row })));
    },
    agentComponentVersion: {
      findMany: ({ where }: { where: Row }) =>
        Promise.resolve(
          store.versions
            .filter((row) => matches(row, where))
            .map((row) => ({ ...row }))
        ),
      deleteMany: ({ where }: { where: Row }) => {
        const before = store.versions.length;
        store.versions = store.versions.filter((row) => !matches(row, where));
        return Promise.resolve({ count: before - store.versions.length });
      },
    },
    definitionVersion: {
      findMany: ({ where }: { where: Row }) =>
        Promise.resolve(
          store.definitionVersions.filter((row) => matches(row, where))
        ),
    },
    agentComponent: {
      ...findFirst(() => store.components),
      findMany: ({ where }: { where: Row }) =>
        Promise.resolve(store.components.filter((row) => matches(row, where))),
    },
    agentComponentSessionUsage: findFirst(() => store.usages),
    agentComponentInvocation: findFirst(() => store.invocations),
  };
}

function sameFamily(a: Row, b: Row): boolean {
  return (
    a.organizationId === b.organizationId &&
    a.componentKind === b.componentKind &&
    a.componentKey === b.componentKey &&
    a.source === b.source
  );
}

function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, condition]) =>
    key === "OR"
      ? (condition as Row[]).some((arm) => matches(row, arm))
      : matchesField(row[key], condition)
  );
}

function matchesField(value: unknown, condition: unknown): boolean {
  if (condition === null) {
    return value === null || value === undefined;
  }
  if (typeof condition !== "object") {
    return value === condition;
  }
  const operator = condition as Row;
  if ("in" in operator) {
    return (operator.in as unknown[]).includes(value);
  }
  if ("equals" in operator) {
    const expected = String(operator.equals).replace(LIKE_ESCAPE_RE, "$1");
    return operator.mode === "insensitive"
      ? String(value).toLowerCase() === expected.toLowerCase()
      : value === expected;
  }
  return (
    value !== null &&
    typeof value === "object" &&
    matches(value as Row, operator)
  );
}

function isSqlObject(
  sql: { values: unknown[] } | TemplateStringsArray
): sql is { values: unknown[] } {
  return !Array.isArray(sql);
}
