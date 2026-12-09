import { Priority } from "@repo/api/src/types/common";
import { SearchMode } from "@repo/api/src/types/search";
import {
  OFFERED_SEARCH_ENTITY_TYPES,
  SearchEntityType,
} from "@repo/api/src/types/search-entity-kind";
import {
  PriorityFilterKind,
  SearchFilterOperator,
} from "@repo/api/src/types/search-query";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from "vitest";

vi.mock("@repo/database", () => ({
  withDb: vi.fn(),
  Prisma: {
    empty: { strings: [""], values: [] },
    sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({
      strings: [...strings],
      values,
    }),
    join: (items: unknown[], separator = ",") => ({ join: items, separator }),
    QueryMode: { insensitive: "insensitive" },
  },
}));

import { withDb } from "@repo/database";
import {
  decodeCursor,
  reauthorizeHits,
  searchFtsService,
  type UnifiedSearchParams,
} from "./search-fts-service";

const mockWithDb = vi.mocked(withDb);
const ORG = "11111111-1111-1111-1111-111111111111";
const EXACT_ID_PREDICATE = /entity_id"?\s*=/;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

type Candidate = {
  entity_type: string;
  entity_id: string;
  title: string;
  snippet: string;
  rank: number;
  updated_at: Date;
  slug: string | null;
  entity_subtype: string | null;
  team_id: string | null;
  anchor_entity_id: string | null;
};

function sqlText(node: unknown): string {
  if (node === null || node === undefined) {
    return "";
  }
  if (node instanceof Date) {
    return node.toISOString();
  }
  if (typeof node === "object") {
    const n = node as {
      strings?: string[];
      values?: unknown[];
      join?: unknown[];
      separator?: unknown;
    };
    if (Array.isArray(n.join)) {
      const sep = typeof n.separator === "string" ? n.separator : " ";
      return n.join.map(sqlText).join(sep);
    }
    if (Array.isArray(n.strings)) {
      const values = n.values ?? [];
      let sql = "";
      n.strings.forEach((str, i) => {
        sql += str;
        if (i < values.length) {
          sql += sqlText(values[i]);
        }
      });
      return sql;
    }
    return "";
  }
  return String(node);
}

function isExactLaneSql(text: string): boolean {
  return text.includes("lower(") || EXACT_ID_PREDICATE.test(text);
}

function candidateQueryText(db: { $queryRaw: Mock }): string {
  const call = db.$queryRaw.mock.calls.find(
    (c: unknown[]) => !isExactLaneSql(sqlText(c[0]))
  );
  return sqlText(call?.[0]);
}

function exactQueryText(db: { $queryRaw: Mock }): string {
  const call = db.$queryRaw.mock.calls.find((c: unknown[]) =>
    isExactLaneSql(sqlText(c[0]))
  );
  return sqlText(call?.[0]);
}

function countOccurrences(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

function installDb(options: {
  candidates: Candidate[];
  visible: Partial<Record<string, string[]>>;
  transcriptGateOn?: boolean;
  exactCandidates?: Candidate[];
  ownerUserIds?: string[];
  projectRows?: Array<{ id: string }>;
  organizationLookup?: { searchIncludeTranscripts: boolean } | null;
}) {
  const findFor = (type: string) =>
    vi.fn(
      (args: { where: { id: { in: string[] }; [key: string]: unknown } }) => {
        const requested = args.where.id.in;
        const allowed = new Set(options.visible[type] ?? []);
        return Promise.resolve(
          requested.filter((id) => allowed.has(id)).map((id) => ({ id }))
        );
      }
    );

  const sessionFindMany = vi.fn(
    (args: { where: { artifactId: { in: string[] } } }) => {
      const requested = args.where.artifactId.in;
      const allowed = new Set(
        options.visible[SearchEntityType.AgentSession] ?? []
      );
      return Promise.resolve(
        requested
          .filter((id) => allowed.has(id))
          .map((id) => ({ artifactId: id }))
      );
    }
  );

  const queryRaw = vi.fn((node: unknown) => {
    const text = sqlText(node);
    return Promise.resolve(
      isExactLaneSql(text)
        ? (options.exactCandidates ?? [])
        : options.candidates
    );
  });

  const projectFindMany = vi.fn(
    (args: { where: { id?: { in: string[] }; organizationId?: string } }) => {
      if (args.where.id?.in) {
        const requested = args.where.id.in;
        const allowed = new Set(
          options.visible[SearchEntityType.Project] ?? []
        );
        return Promise.resolve(
          requested.filter((id) => allowed.has(id)).map((id) => ({ id }))
        );
      }
      return Promise.resolve(options.projectRows ?? []);
    }
  );

  const db = {
    $queryRaw: queryRaw,
    artifact: { findMany: findFor(SearchEntityType.Document) },
    project: { findMany: projectFindMany },
    user: {
      findMany: vi.fn(() =>
        Promise.resolve((options.ownerUserIds ?? []).map((id) => ({ id })))
      ),
    },
    sessionDetail: { findMany: sessionFindMany },
    comment: { findMany: findFor(SearchEntityType.Comment) },
    pullRequestDetail: { findMany: findFor(SearchEntityType.PullRequest) },
    branchDetail: { findMany: findFor(SearchEntityType.Branch) },
    agentComponent: { findMany: findFor(SearchEntityType.AgentComponent) },
    organization: {
      findUnique: vi.fn(
        (args: {
          where?: Record<string, unknown>;
          select?: Record<string, unknown>;
        }) => {
          const validShape =
            args?.where !== undefined &&
            Object.keys(args.where).length === 1 &&
            typeof args.where.id === "string" &&
            args.where.id.length > 0 &&
            args?.select !== undefined &&
            Object.keys(args.select).length === 1 &&
            args.select.searchIncludeTranscripts === true;
          if (!validShape) {
            return Promise.resolve(null);
          }
          return Promise.resolve(
            options.organizationLookup === undefined
              ? { searchIncludeTranscripts: options.transcriptGateOn ?? false }
              : options.organizationLookup
          );
        }
      ),
    },
  };
  mockWithDb.mockImplementation((cb) => Promise.resolve(cb(db as never)));
  return db;
}

function baseParams(
  over: Partial<UnifiedSearchParams> = {}
): UnifiedSearchParams {
  return {
    organizationId: ORG,
    query: "acme",
    mode: SearchMode.Fulltext,
    types: [],
    since: null,
    until: null,
    limit: 25,
    cursor: null,
    filters: {},
    ...over,
  };
}

function candidate(over: Partial<Candidate> = {}): Candidate {
  return {
    entity_type: SearchEntityType.Document,
    entity_id: "aaaaaaaa-0000-0000-0000-000000000001",
    title: "Acme",
    snippet: "<b>Acme</b>",
    rank: 0.5,
    updated_at: new Date("2026-01-01"),
    slug: null,
    entity_subtype: null,
    team_id: null,
    anchor_entity_id: null,
    ...over,
  };
}

describe("searchFtsService.searchUnified — doomed owner/project filter branch", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it("returns an empty page (no exact-lookup re-run) for a doomed filter on a paginated request", async () => {
    const uuid = "aaaaaaaa-0000-0000-0000-00000000feed";
    const db = installDb({
      candidates: [],
      exactCandidates: [candidate({ entity_id: uuid })],
      visible: { [SearchEntityType.Document]: [uuid] },
      ownerUserIds: [],
    });
    const res = await searchFtsService.searchUnified(
      baseParams({
        filters: { owner: ["nobody"] },
        idLookup: { uuid },
        cursor: {
          rank: 0,
          updatedAt: "2026-01-01T00:00:00.000Z",
          entityType: SearchEntityType.Document,
          entityId: "prev",
        },
      })
    );
    expect(res.results).toEqual([]);
    expect(res.nextCursor).toBeNull();
    expect(db.$queryRaw).not.toHaveBeenCalled();
    expect(mockWithDb).toHaveBeenCalledTimes(1);
  });

  it("still resolves an exact id/slug hit on the first page even when the owner filter is doomed", async () => {
    const uuid = "aaaaaaaa-0000-0000-0000-00000000dead";
    installDb({
      candidates: [],
      exactCandidates: [candidate({ entity_id: uuid })],
      visible: { [SearchEntityType.Document]: [uuid] },
      ownerUserIds: [],
    });
    const res = await searchFtsService.searchUnified(
      baseParams({
        filters: { owner: ["nobody"] },
        idLookup: { uuid },
        cursor: null,
      })
    );
    expect(res.results.map((r) => r.entityId)).toEqual([uuid]);
    expect(res.nextCursor).toBeNull();
  });
});

describe("searchFtsService.searchUnified — exact lane with no match predicate", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it("skips the exact-lane DB query entirely when idLookup carries neither uuid nor slug", async () => {
    const db = installDb({
      candidates: [candidate({ entity_id: "fts-1" })],
      visible: { [SearchEntityType.Document]: ["fts-1"] },
    });
    const res = await searchFtsService.searchUnified(
      baseParams({ idLookup: {} })
    );
    expect(res.results.map((r) => r.entityId)).toEqual(["fts-1"]);
    expect(db.$queryRaw).toHaveBeenCalledTimes(1);
    expect(mockWithDb).toHaveBeenCalledTimes(2);
  });

  it("ORs the uuid and slug match clauses when idLookup carries both", async () => {
    const uuid = "aaaaaaaa-0000-0000-0000-00000000abcd";
    const db = installDb({
      candidates: [],
      exactCandidates: [candidate({ entity_id: uuid })],
      visible: { [SearchEntityType.Document]: [uuid] },
    });
    await searchFtsService.searchUnified(
      baseParams({ idLookup: { uuid, slug: "PRO-9" } })
    );
    const text = exactQueryText(db);
    expect(text).toContain(" OR ");
  });
});

describe("searchFtsService.searchUnified — next-cursor anchor on an over-filled page", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it("anchors the cursor on the last authorized FTS hit that fit the page, not the last scanned row", async () => {
    const c1 = candidate({
      entity_id: "c1",
      rank: 0.9,
      updated_at: new Date("2026-03-03"),
    });
    const c2 = candidate({
      entity_id: "c2",
      rank: 0.8,
      updated_at: new Date("2026-03-02"),
    });
    const c3 = candidate({
      entity_id: "c3",
      rank: 0.7,
      updated_at: new Date("2026-03-01"),
    });
    installDb({
      candidates: [c1, c2, c3],
      visible: { [SearchEntityType.Document]: ["c1", "c2", "c3"] },
    });

    const res = await searchFtsService.searchUnified(baseParams({ limit: 2 }));

    expect(res.results.map((r) => r.entityId)).toEqual(["c1", "c2"]);
    const decoded = decodeCursor(res.nextCursor as string);
    expect(decoded?.entityId).toBe("c2");
  });

  it("anchors on the last SCANNED candidate (not an authorizedFts slot) when the page is under-filled", async () => {
    const rawIds = Array.from({ length: 11 }, (_, i) => `r${i}`);
    const candidates = rawIds.map((id, i) =>
      candidate({
        entity_id: id,
        rank: 1 - i * 0.01,
        updated_at: new Date(2026, 0, 11 - i),
      })
    );
    installDb({
      candidates,
      visible: { [SearchEntityType.Document]: ["r0", "r1"] },
    });

    const res = await searchFtsService.searchUnified(baseParams({ limit: 5 }));

    expect(res.results.map((r) => r.entityId)).toEqual(["r0", "r1"]);
    expect(res.nextCursor).not.toBeNull();
    const decoded = decodeCursor(res.nextCursor as string);
    expect(decoded?.entityId).toBe("r10");
  });
});

describe("searchFtsService.searchUnified — cursor anchor guard against an unclamped limit", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it("degrades to a null cursor instead of throwing when limit is negative and the corpus is empty", async () => {
    installDb({ candidates: [], visible: {} });
    const res = await searchFtsService.searchUnified(baseParams({ limit: -5 }));
    expect(res.results).toEqual([]);
    expect(res.nextCursor).toBeNull();
  });
});

describe("buildTsQuery — mode dispatch", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it("uses websearch_to_tsquery (not the Prefix to_tsquery path) for Fulltext mode", async () => {
    const db = installDb({ candidates: [], visible: {} });
    await searchFtsService.searchUnified(
      baseParams({ mode: SearchMode.Fulltext, query: "fulltextmarker" })
    );
    const text = candidateQueryText(db);
    expect(text).toContain("websearch_to_tsquery");
    expect(text).not.toContain("fulltextmarker:*");
  });
});

describe("buildTsQuery / toPrefixTsQueryExpression — Prefix mode", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it("falls back to a websearch query when a Prefix-mode query has no alphanumeric token", async () => {
    const db = installDb({ candidates: [], visible: {} });
    await searchFtsService.searchUnified(
      baseParams({ mode: SearchMode.Prefix, query: "!!!" })
    );
    const text = candidateQueryText(db);
    expect(text).toContain("websearch_to_tsquery");
    expect(text).toContain("!!!");
  });

  it("builds a to_tsquery expression with the trailing token as a prefix", async () => {
    const db = installDb({ candidates: [], visible: {} });
    await searchFtsService.searchUnified(
      baseParams({ mode: SearchMode.Prefix, query: "impl pla" })
    );
    const text = candidateQueryText(db);
    expect(text).not.toContain("websearch_to_tsquery");
    expect(text).toContain("to_tsquery");
    expect(text).toContain("impl & pla:*");
  });
});

describe("runCandidateQuery — type/since/until filters", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it("applies the type, since, and until filters as bound SQL fragments", async () => {
    const since = new Date("2026-01-01T00:00:00.000Z");
    const until = new Date("2026-02-01T00:00:00.000Z");
    const db = installDb({
      candidates: [candidate({ entity_id: "d1" })],
      visible: { [SearchEntityType.Document]: ["d1"] },
    });
    await searchFtsService.searchUnified(
      baseParams({ types: [SearchEntityType.Document], since, until })
    );
    const text = candidateQueryText(db);
    expect(text).toContain('"entity_type" IN (');
    expect(text).toContain(`"updated_at" >= ${since.toISOString()}`);
    expect(text).toContain(`"updated_at" <= ${until.toISOString()}`);
  });

  it("scopes an unfiltered scan to the offered kinds, never a retired one (ISS-12435)", async () => {
    const db = installDb({
      candidates: [candidate({ entity_id: "d1" })],
      visible: { [SearchEntityType.Document]: ["d1"] },
    });
    await searchFtsService.searchUnified(baseParams({ types: [] }));
    const text = candidateQueryText(db);
    expect(text).toContain('"entity_type" IN (');
    for (const offered of OFFERED_SEARCH_ENTITY_TYPES) {
      expect(text).toContain(offered);
    }
    expect(text).not.toContain(`${SearchEntityType.Loop},`);
    expect(text).not.toContain(`${SearchEntityType.Loop})`);
  });

  it("matches nothing when the types filter names only a retired kind (ISS-12435)", async () => {
    const db = installDb({
      candidates: [],
      visible: {},
    });
    await searchFtsService.searchUnified(
      baseParams({ types: [SearchEntityType.Loop] })
    );
    const text = candidateQueryText(db);
    expect(text).toContain("AND FALSE");
    expect(text).not.toContain('"entity_type" IN (');
  });
});

describe("priorityPredicate — ordinal comparison operators", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it("emits a bare = for the = operator (CASE embedded, no comparison-chain marker)", async () => {
    const db = installDb({ candidates: [], visible: {} });
    await searchFtsService.searchUnified(
      baseParams({
        filters: {
          priority: {
            kind: PriorityFilterKind.Ordinal,
            operator: SearchFilterOperator.Eq,
            value: Priority.High,
          },
        },
      })
    );
    const text = candidateQueryText(db);
    expect(text).toContain('CASE "priority"');
    expect(text).not.toContain("IS DISTINCT FROM");
    expect(text).not.toContain("<");
    expect(text).not.toContain(">");
  });

  it("emits >= for the >= operator", async () => {
    const db = installDb({ candidates: [], visible: {} });
    await searchFtsService.searchUnified(
      baseParams({
        filters: {
          priority: {
            kind: PriorityFilterKind.Ordinal,
            operator: SearchFilterOperator.Gte,
            value: Priority.High,
          },
        },
      })
    );
    expect(candidateQueryText(db)).toContain(" >= ");
  });

  it("emits IS DISTINCT FROM for the != operator", async () => {
    const db = installDb({ candidates: [], visible: {} });
    await searchFtsService.searchUnified(
      baseParams({
        filters: {
          priority: {
            kind: PriorityFilterKind.Ordinal,
            operator: SearchFilterOperator.Neq,
            value: Priority.High,
          },
        },
      })
    );
    expect(candidateQueryText(db)).toContain("IS DISTINCT FROM");
  });

  it("emits > for the > operator", async () => {
    const db = installDb({ candidates: [], visible: {} });
    await searchFtsService.searchUnified(
      baseParams({
        filters: {
          priority: {
            kind: PriorityFilterKind.Ordinal,
            operator: SearchFilterOperator.Gt,
            value: Priority.High,
          },
        },
      })
    );
    expect(candidateQueryText(db)).toContain(" > ");
  });

  it("emits < for the < operator", async () => {
    const db = installDb({ candidates: [], visible: {} });
    await searchFtsService.searchUnified(
      baseParams({
        filters: {
          priority: {
            kind: PriorityFilterKind.Ordinal,
            operator: SearchFilterOperator.Lt,
            value: Priority.High,
          },
        },
      })
    );
    expect(candidateQueryText(db)).toContain(" < ");
  });

  it("emits <= for the <= operator", async () => {
    const db = installDb({ candidates: [], visible: {} });
    await searchFtsService.searchUnified(
      baseParams({
        filters: {
          priority: {
            kind: PriorityFilterKind.Ordinal,
            operator: SearchFilterOperator.Lte,
            value: Priority.High,
          },
        },
      })
    );
    expect(candidateQueryText(db)).toContain(" <= ");
  });
});

describe("updatedPredicate — bound comparison operators", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it("emits < for the < operator", async () => {
    const date = new Date("2026-01-01");
    const db = installDb({ candidates: [], visible: {} });
    await searchFtsService.searchUnified(
      baseParams({
        filters: {
          updated: {
            kind: "bound",
            operator: SearchFilterOperator.Lt,
            date,
          },
        },
      })
    );
    expect(candidateQueryText(db)).toContain(
      `"updated_at" < ${date.toISOString()}`
    );
  });

  it("emits >= for the >= operator", async () => {
    const date = new Date("2026-01-01");
    const db = installDb({ candidates: [], visible: {} });
    await searchFtsService.searchUnified(
      baseParams({
        filters: {
          updated: {
            kind: "bound",
            operator: SearchFilterOperator.Gte,
            date,
          },
        },
      })
    );
    expect(candidateQueryText(db)).toContain(
      `"updated_at" >= ${date.toISOString()}`
    );
  });

  it("emits <= for the <= operator", async () => {
    const date = new Date("2026-01-01");
    const db = installDb({ candidates: [], visible: {} });
    await searchFtsService.searchUnified(
      baseParams({
        filters: {
          updated: {
            kind: "bound",
            operator: SearchFilterOperator.Lte,
            date,
          },
        },
      })
    );
    expect(candidateQueryText(db)).toContain(
      `"updated_at" <= ${date.toISOString()}`
    );
  });

  it("falls back to the whole-day range for an operator with no explicit case (!=)", async () => {
    const date = new Date("2026-01-01");
    const nextDay = new Date(date.getTime() + ONE_DAY_MS);
    const db = installDb({ candidates: [], visible: {} });
    await searchFtsService.searchUnified(
      baseParams({
        filters: {
          updated: {
            kind: "bound",
            operator: SearchFilterOperator.Neq,
            date,
          },
        },
      })
    );
    const text = candidateQueryText(db);
    expect(text).toContain(`"updated_at" >= ${date.toISOString()}`);
    expect(text).toContain(`"updated_at" < ${nextDay.toISOString()}`);
    expect(nextDay.getTime()).toBeGreaterThan(date.getTime());
  });
});

describe("cursorPredicate — rank expression by query mode", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it("compares against a literal 0 rank when the query text is empty (no ts_rank_cd anywhere)", async () => {
    const db = installDb({
      candidates: [candidate({ entity_id: "d1" })],
      visible: { [SearchEntityType.Document]: ["d1"] },
    });
    const res = await searchFtsService.searchUnified(
      baseParams({
        query: "",
        cursor: {
          rank: 0,
          updatedAt: "2026-01-01T00:00:00.000Z",
          entityType: SearchEntityType.Document,
          entityId: "prev",
        },
      })
    );
    const text = candidateQueryText(db);
    expect(text).not.toContain("ts_rank_cd");
    expect(countOccurrences(text, "0::float8")).toBeGreaterThanOrEqual(5);
    expect(res.results.map((r) => r.entityId)).toEqual(["d1"]);
  });

  it("compares against ts_rank_cd (not a literal 0) when the query carries real text", async () => {
    const db = installDb({
      candidates: [candidate({ entity_id: "d1" })],
      visible: { [SearchEntityType.Document]: ["d1"] },
    });
    await searchFtsService.searchUnified(
      baseParams({
        query: "acme",
        cursor: {
          rank: 0.5,
          updatedAt: "2026-01-01T00:00:00.000Z",
          entityType: SearchEntityType.Document,
          entityId: "prev",
        },
      })
    );
    const text = candidateQueryText(db);
    expect(countOccurrences(text, "ts_rank_cd")).toBeGreaterThanOrEqual(5);
    expect(text).not.toContain("0::float8");
  });
});

describe("reauthorizeHits — agent_session transcript gate fallback", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it("treats a missing organization row as the gate being OFF (fail-closed)", async () => {
    const db = installDb({
      candidates: [],
      visible: { [SearchEntityType.AgentSession]: ["sess-1"] },
      organizationLookup: null,
    });
    const authorized = await reauthorizeHits(ORG, [
      candidate({
        entity_type: SearchEntityType.AgentSession,
        entity_id: "sess-1",
      }),
    ]);
    expect(authorized.has(`${SearchEntityType.AgentSession}:sess-1`)).toBe(
      false
    );
    expect(authorized.size).toBe(0);
    expect(db.sessionDetail.findMany).not.toHaveBeenCalled();
    expect(db.organization.findUnique).toHaveBeenCalledWith({
      where: { id: ORG },
      select: { searchIncludeTranscripts: true },
    });
  });

  it("authorizes and queries the session through the exact where/select shape when the gate is ON", async () => {
    const db = installDb({
      candidates: [],
      visible: { [SearchEntityType.AgentSession]: ["sess-1"] },
      transcriptGateOn: true,
    });
    const authorized = await reauthorizeHits(ORG, [
      candidate({
        entity_type: SearchEntityType.AgentSession,
        entity_id: "sess-1",
      }),
    ]);
    expect(authorized.has(`${SearchEntityType.AgentSession}:sess-1`)).toBe(
      true
    );
    expect(db.sessionDetail.findMany).toHaveBeenCalledWith({
      where: {
        artifactId: { in: ["sess-1"] },
        artifact: { is: { organizationId: ORG } },
      },
      select: { artifactId: true },
    });
    expect(db.organization.findUnique).toHaveBeenCalledWith({
      where: { id: ORG },
      select: { searchIncludeTranscripts: true },
    });
  });
});

describe("toSearchHit — snippet and teamId field mapping", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it("falls back to the title when the snippet is whitespace-only", async () => {
    installDb({
      candidates: [
        candidate({ entity_id: "d1", title: "My Title", snippet: "   " }),
      ],
      visible: { [SearchEntityType.Document]: ["d1"] },
    });
    const res = await searchFtsService.searchUnified(baseParams());
    expect(res.results[0].snippet).toBe("My Title");
  });

  it("populates teamId when the projection column is set", async () => {
    installDb({
      candidates: [
        candidate({
          entity_type: SearchEntityType.Project,
          entity_id: "p1",
          team_id: "team-123",
        }),
      ],
      visible: { [SearchEntityType.Project]: ["p1"] },
    });
    const res = await searchFtsService.searchUnified(baseParams());
    expect(res.results[0].teamId).toBe("team-123");
  });
});
