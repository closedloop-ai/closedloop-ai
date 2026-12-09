import { Priority } from "@repo/api/src/types/common";
import { SearchMode } from "@repo/api/src/types/search";
import { SearchEntityType } from "@repo/api/src/types/search-entity-kind";
import {
  PriorityFilterKind,
  SearchFilterOperator,
  type SearchFilters,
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
  searchFtsService,
  type UnifiedSearchParams,
} from "./search-fts-service";

const mockWithDb = withDb as unknown as Mock;
const ORG = "11111111-1111-1111-1111-111111111111";

type SqlNode =
  | { strings: string[]; values: unknown[] }
  | { join: unknown[]; separator: string }
  | string
  | number
  | Date
  | null
  | undefined;

function flattenSql(node: SqlNode): { sql: string; values: unknown[] } {
  if (node === null || node === undefined) {
    return { sql: "", values: [] };
  }
  if (
    typeof node === "string" ||
    typeof node === "number" ||
    node instanceof Date
  ) {
    return { sql: "?", values: [node] };
  }
  if ("join" in node) {
    const parts = node.join.map((item) => flattenSql(item as SqlNode));
    return {
      sql: parts.map((p) => p.sql).join(node.separator),
      values: parts.flatMap((p) => p.values),
    };
  }
  let sql = "";
  const values: unknown[] = [];
  node.strings.forEach((str, i) => {
    sql += str;
    if (i < node.values.length) {
      const inner = flattenSql(node.values[i] as SqlNode);
      sql += inner.sql;
      values.push(...inner.values);
    }
  });
  return { sql, values };
}

function installDb(options: {
  candidates: Array<{
    entity_type: string;
    entity_id: string;
    priority?: string | null;
  }>;
  ownerUserIds?: string[];
  projectRows?: Array<{ id: string }>;
  capture: (captured: { sql: string; values: unknown[] }) => void;
}) {
  const authorizeAll = () =>
    vi.fn((args: { where: { id: { in: string[] } } }) =>
      Promise.resolve(args.where.id.in.map((id) => ({ id })))
    );

  const queryRaw = vi.fn((node: SqlNode) => {
    const flattened = flattenSql(node);
    if (queryRaw.mock.calls.length === 1) {
      options.capture(flattened);
    }
    const wantsUnsetPriority = flattened.sql.includes('"priority" IS NULL');
    return Promise.resolve(
      options.candidates
        .filter(
          (c) =>
            !(Object.hasOwn(c, "priority") && wantsUnsetPriority) ||
            c.priority === null
        )
        .map((c) => ({
          entity_type: c.entity_type,
          entity_id: c.entity_id,
          title: "T",
          snippet: "T",
          rank: 0,
          updated_at: new Date("2026-01-01"),
          slug: null,
          entity_subtype: null,
          team_id: null,
          anchor_entity_id: null,
        }))
    );
  });

  const db = {
    $queryRaw: queryRaw,
    user: {
      findMany: vi.fn(() =>
        Promise.resolve((options.ownerUserIds ?? []).map((id) => ({ id })))
      ),
    },
    project: {
      findMany: vi.fn(() => Promise.resolve(options.projectRows ?? [])),
    },
    artifact: { findMany: authorizeAll() },
  };
  mockWithDb.mockImplementation((cb: (d: unknown) => unknown) => cb(db));
  return db;
}

function baseParams(
  filters: SearchFilters,
  query = "acme"
): UnifiedSearchParams {
  return {
    organizationId: ORG,
    query,
    mode: SearchMode.Fulltext,
    types: [],
    since: null,
    until: null,
    limit: 25,
    cursor: null,
    filters,
  };
}

describe("searchFtsService.searchUnified — query-language filters (FEA-3930)", () => {
  let captured: { sql: string; values: unknown[] };

  beforeEach(() => {
    vi.clearAllMocks();
    captured = { sql: "", values: [] };
  });
  afterEach(() => vi.restoreAllMocks());

  it("org-scoping is always the leading predicate, even with filters", async () => {
    installDb({
      candidates: [{ entity_type: SearchEntityType.Document, entity_id: "d1" }],
      capture: (c) => {
        captured = c;
      },
    });
    await searchFtsService.searchUnified(
      baseParams({
        status: { operator: SearchFilterOperator.Eq, value: "TODO" },
      })
    );
    expect(captured.sql).toContain('"organization_id" = ');
    expect(captured.values).toContain(ORG);
  });

  it("@owner → assignee_id IN over the resolved user ids", async () => {
    const db = installDb({
      candidates: [{ entity_type: SearchEntityType.Document, entity_id: "d1" }],
      ownerUserIds: ["user-a", "user-b"],
      capture: (c) => {
        captured = c;
      },
    });
    await searchFtsService.searchUnified(
      baseParams({ owner: ["alice", "bob"] })
    );
    expect(db.user.findMany).toHaveBeenCalledTimes(1);
    expect(captured.sql).toContain('"assignee_id" IN (');
    expect(captured.values).toContain("user-a");
    expect(captured.values).toContain("user-b");
  });

  it("@owner resolving to zero members short-circuits to an empty page (never ignored)", async () => {
    const db = installDb({
      candidates: [{ entity_type: SearchEntityType.Document, entity_id: "d1" }],
      ownerUserIds: [],
      capture: (c) => {
        captured = c;
      },
    });
    const res = await searchFtsService.searchUnified(
      baseParams({ owner: ["ghost"] })
    );
    expect(res.results).toHaveLength(0);
    expect(res.nextCursor).toBeNull();
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });

  it(":status = → status column equality", async () => {
    installDb({
      candidates: [{ entity_type: SearchEntityType.Document, entity_id: "d1" }],
      capture: (c) => {
        captured = c;
      },
    });
    await searchFtsService.searchUnified(
      baseParams({
        status: { operator: SearchFilterOperator.Eq, value: "IN_PROGRESS" },
      })
    );
    expect(captured.sql).toContain('"status" = ');
    expect(captured.values).toContain("IN_PROGRESS");
  });

  it(":status != → IS DISTINCT FROM (also matches null-status rows)", async () => {
    installDb({
      candidates: [{ entity_type: SearchEntityType.Document, entity_id: "d1" }],
      capture: (c) => {
        captured = c;
      },
    });
    await searchFtsService.searchUnified(
      baseParams({
        status: { operator: SearchFilterOperator.Neq, value: "DONE" },
      })
    );
    expect(captured.sql).toContain('"status" IS DISTINCT FROM ');
    expect(captured.values).toContain("DONE");
  });

  it(":priority >= medium → ordinal CASE compared against the MEDIUM ordinal (1)", async () => {
    installDb({
      candidates: [{ entity_type: SearchEntityType.Document, entity_id: "d1" }],
      capture: (c) => {
        captured = c;
      },
    });
    await searchFtsService.searchUnified(
      baseParams({
        priority: {
          kind: PriorityFilterKind.Ordinal,
          operator: SearchFilterOperator.Gte,
          value: "MEDIUM",
        },
      })
    );
    expect(captured.sql).toContain('CASE "priority"');
    expect(captured.sql).toContain(">= ");
    expect(captured.values).toContain(1);
    expect(captured.values).toContain("MEDIUM");
    expect(captured.values).toContain("URGENT");
  });

  it(":priority = high binds the HIGH ordinal (2)", async () => {
    installDb({
      candidates: [{ entity_type: SearchEntityType.Document, entity_id: "d1" }],
      capture: (c) => {
        captured = c;
      },
    });
    await searchFtsService.searchUnified(
      baseParams({
        priority: {
          kind: PriorityFilterKind.Ordinal,
          operator: SearchFilterOperator.Eq,
          value: "HIGH",
        },
      })
    );
    expect(captured.values).toContain(2);
  });

  it(":priority = NONE → an IS NULL test, never an ordinal comparison", async () => {
    installDb({
      candidates: [{ entity_type: SearchEntityType.Document, entity_id: "d1" }],
      capture: (c) => {
        captured = c;
      },
    });
    await searchFtsService.searchUnified(
      baseParams({
        priority: {
          kind: PriorityFilterKind.Unset,
          operator: SearchFilterOperator.Eq,
        },
      })
    );
    expect(captured.sql).toContain('"priority" IS NULL');
    expect(captured.sql).not.toContain('"priority" IS NOT NULL');
    expect(captured.sql).not.toContain('CASE "priority"');
  });

  it("scopes = NONE to the kinds that can hold a priority", async () => {
    installDb({
      candidates: [{ entity_type: SearchEntityType.Document, entity_id: "d1" }],
      capture: (c) => {
        captured = c;
      },
    });
    await searchFtsService.searchUnified({
      ...baseParams({
        priority: {
          kind: PriorityFilterKind.Unset,
          operator: SearchFilterOperator.Eq,
        },
      }),
      types: [SearchEntityType.Document],
    });

    expect(captured.sql).toContain('"entity_type" IN (');
    expect(captured.values).toContain(SearchEntityType.Document);
    expect(captured.values).toContain(SearchEntityType.Project);
    expect(captured.values).toContain(SearchEntityType.Branch);
    expect(captured.values).toContain(SearchEntityType.AgentSession);
    for (const entityType of [
      SearchEntityType.Comment,
      SearchEntityType.PullRequest,
      SearchEntityType.AgentComponent,
    ]) {
      expect(captured.values).not.toContain(entityType);
    }
  });

  it(":priority != NONE → an IS NOT NULL test", async () => {
    installDb({
      candidates: [{ entity_type: SearchEntityType.Document, entity_id: "d1" }],
      capture: (c) => {
        captured = c;
      },
    });
    await searchFtsService.searchUnified(
      baseParams({
        priority: {
          kind: PriorityFilterKind.Unset,
          operator: SearchFilterOperator.Neq,
        },
      })
    );
    expect(captured.sql).toContain('"priority" IS NOT NULL');
    expect(captured.sql).not.toContain('CASE "priority"');
  });

  it("answers a cleared project for = NONE and never folds it into an ordinal bound", async () => {
    const projectCandidates = [
      {
        entity_type: SearchEntityType.Project,
        entity_id: "proj-cleared",
        priority: null,
      },
      {
        entity_type: SearchEntityType.Project,
        entity_id: "proj-medium",
        priority: Priority.Medium,
      },
    ];
    const authorizedProjects = [{ id: "proj-cleared" }, { id: "proj-medium" }];
    installDb({
      candidates: projectCandidates,
      projectRows: authorizedProjects,
      capture: (c) => {
        captured = c;
      },
    });
    const unset = await searchFtsService.searchUnified(
      baseParams({
        priority: {
          kind: PriorityFilterKind.Unset,
          operator: SearchFilterOperator.Eq,
        },
      })
    );

    expect(captured.sql).toContain('"priority" IS NULL');
    expect(captured.values).toContain(SearchEntityType.Project);
    expect(
      unset.results.map((result) => [result.entityType, result.entityId])
    ).toEqual([[SearchEntityType.Project, "proj-cleared"]]);

    installDb({
      candidates: projectCandidates,
      projectRows: authorizedProjects,
      capture: (c) => {
        captured = c;
      },
    });
    await searchFtsService.searchUnified(
      baseParams({
        priority: {
          kind: PriorityFilterKind.Ordinal,
          operator: SearchFilterOperator.Gte,
          value: Priority.Low,
        },
      })
    );

    expect(captured.sql).toContain('CASE "priority"');
    expect(captured.values).toContain(0);
    expect(captured.sql).not.toContain('"priority" IS NULL');
  });

  it(":project → resolves slug/name to ids then project_id IN", async () => {
    const db = installDb({
      candidates: [{ entity_type: SearchEntityType.Document, entity_id: "d1" }],
      projectRows: [{ id: "proj-1" }, { id: "proj-2" }],
      capture: (c) => {
        captured = c;
      },
    });
    await searchFtsService.searchUnified(
      baseParams({ project: { value: "acme-web" } })
    );
    expect(db.project.findMany).toHaveBeenCalledTimes(1);
    expect(captured.sql).toContain('"project_id" IN (');
    expect(captured.values).toContain("proj-1");
    expect(captured.values).toContain("proj-2");
  });

  it(":project resolving to zero projects short-circuits to empty", async () => {
    const db = installDb({
      candidates: [{ entity_type: SearchEntityType.Document, entity_id: "d1" }],
      projectRows: [],
      capture: (c) => {
        captured = c;
      },
    });
    const res = await searchFtsService.searchUnified(
      baseParams({ project: { value: "nope" } })
    );
    expect(res.results).toHaveLength(0);
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });

  it(":updated bound → updated_at comparison with the bound date", async () => {
    installDb({
      candidates: [{ entity_type: SearchEntityType.Document, entity_id: "d1" }],
      capture: (c) => {
        captured = c;
      },
    });
    const date = new Date("2026-07-01T00:00:00.000Z");
    await searchFtsService.searchUnified(
      baseParams({
        updated: { kind: "bound", operator: SearchFilterOperator.Gt, date },
      })
    );
    expect(captured.sql).toContain('"updated_at" > ');
    expect(captured.values).toContainEqual(date);
  });

  it(":updated range → an inclusive updated_at window", async () => {
    installDb({
      candidates: [{ entity_type: SearchEntityType.Document, entity_id: "d1" }],
      capture: (c) => {
        captured = c;
      },
    });
    const from = new Date("2026-07-01T00:00:00.000Z");
    const to = new Date("2026-07-15T00:00:00.000Z");
    await searchFtsService.searchUnified(
      baseParams({ updated: { kind: "range", from, to } })
    );
    expect(captured.sql).toContain('"updated_at" >= ');
    expect(captured.sql).toContain('"updated_at" <= ');
    expect(captured.values).toContainEqual(from);
    expect(captured.values).toContainEqual(to);
  });

  it("empty text + only filters is valid: no tsv match, recency-ordered, rank 0", async () => {
    installDb({
      candidates: [{ entity_type: SearchEntityType.Document, entity_id: "d1" }],
      capture: (c) => {
        captured = c;
      },
    });
    const res = await searchFtsService.searchUnified(
      baseParams(
        { status: { operator: SearchFilterOperator.Eq, value: "TODO" } },
        ""
      )
    );
    expect(captured.sql).not.toContain('"tsv" @@');
    expect(captured.sql).toContain('"status" = ');
    expect(res.results).toHaveLength(1);
  });

  it("full-text text keeps the tsv match predicate alongside a filter", async () => {
    installDb({
      candidates: [{ entity_type: SearchEntityType.Document, entity_id: "d1" }],
      capture: (c) => {
        captured = c;
      },
    });
    await searchFtsService.searchUnified(
      baseParams(
        { status: { operator: SearchFilterOperator.Eq, value: "TODO" } },
        "rocket"
      )
    );
    expect(captured.sql).toContain('"tsv" @@');
    expect(captured.sql).toContain('"status" = ');
  });
});
