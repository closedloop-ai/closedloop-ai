import { AGENT_COMPONENT_DETAIL_SESSIONS_TAB_MAX_ROWS } from "@repo/api/src/types/agent-component";
import type * as DatabaseModule from "@repo/database";
import { Prisma } from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  findMany: vi.fn(),
  queryRaw: vi.fn(),
  loadListTranscriptVerdicts: vi.fn(),
}));

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  withDb: mocks.withDb,
}));

vi.mock("../../agent-sessions/service/list-transcript-dispositions", () => ({
  loadListTranscriptVerdicts: mocks.loadListTranscriptVerdicts,
}));
vi.mock("../../agent-sessions/service/logical-session-usage", () => ({
  withLogicalSessionUsageForRecords: (
    _organizationId: string,
    records: unknown
  ) => Promise.resolve(records),
}));
vi.mock("../../agent-sessions/service/projections", () => ({
  toSessionListItem: (record: { artifactId: string }) => ({
    id: record.artifactId,
  }),
}));

import { listSessionsByArtifactIds } from "../../agent-sessions/service/list-by-artifact-ids";

const ORGANIZATION_ID = "00000000-0000-4000-8000-0000000000ff";

const HEAVY_SESSION_COUNT = 1218;

const LIGHT_SESSION_COUNT = 12;

function sessionId(index: number): string {
  return `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
}

function sessionIds(count: number): string[] {
  return Array.from({ length: count }, (_, i) => sessionId(i + 1));
}

function installDb(): void {
  mocks.queryRaw.mockImplementation(
    (_strings: TemplateStringsArray, ...values: unknown[]) => {
      const [ids, , limitSql] = values;
      if (!(Array.isArray(ids) && limitSql instanceof Prisma.Sql)) {
        throw new Error("unexpected ordered-id read shape");
      }
      const [limit] = limitSql.values;
      const kept = typeof limit === "number" ? ids.slice(0, limit) : ids;
      return Promise.resolve(kept.map((id) => ({ artifactId: id })));
    }
  );
  mocks.findMany.mockImplementation(
    (args: { where: { artifactId: { in: string[] } } }) =>
      Promise.resolve(
        args.where.artifactId.in.map((id) => ({
          artifactId: id,
          sourceArtifactId: null,
          externalSessionId: `ext-${id}`,
          computeTarget: { id: "ct-1" },
        }))
      )
  );
  mocks.withDb.mockImplementation(
    (
      fn: (db: {
        sessionDetail: { findMany: typeof mocks.findMany };
        $queryRaw: typeof mocks.queryRaw;
      }) => void
    ) =>
      fn({
        sessionDetail: { findMany: mocks.findMany },
        $queryRaw: mocks.queryRaw,
      })
  );
}

function orderedIdRead(): Prisma.Sql {
  const [strings, ...values] = mocks.queryRaw.mock.calls[0] ?? [];
  return Prisma.sql(strings, ...values);
}

function collapse(sql: string): string {
  return sql.replace(WHITESPACE_G, " ").trim();
}

const WHITESPACE_G = /\s+/g;
const LOGICAL_DEFAULT_ORDER =
  "ORDER BY COALESCE(sd.merged_last_activity_at, sd.last_activity_at) DESC, sd.session_started_at DESC, sd.artifact_id DESC";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.loadListTranscriptVerdicts.mockResolvedValue(new Map());
});

describe("ISS-5464 sessionsTab payload bound", () => {
  it("caps a heavy component's session summaries at the declared bound", async () => {
    installDb();

    const items = await listSessionsByArtifactIds(
      ORGANIZATION_ID,
      sessionIds(HEAVY_SESSION_COUNT),
      AGENT_COMPONENT_DETAIL_SESSIONS_TAB_MAX_ROWS
    );

    expect(items).toHaveLength(AGENT_COMPONENT_DETAIL_SESSIONS_TAB_MAX_ROWS);
  });

  it("pushes the bound into the query, after the recency sort", async () => {
    installDb();

    await listSessionsByArtifactIds(
      ORGANIZATION_ID,
      sessionIds(HEAVY_SESSION_COUNT),
      AGENT_COMPONENT_DETAIL_SESSIONS_TAB_MAX_ROWS
    );

    const read = orderedIdRead();
    expect(collapse(read.sql)).toContain(`${LOGICAL_DEFAULT_ORDER} LIMIT ?`);
    expect(read.values.at(-1)).toBe(
      AGENT_COMPONENT_DETAIL_SESSIONS_TAB_MAX_ROWS
    );
    expect(mocks.findMany.mock.calls[0][0]).not.toHaveProperty("take");
  });

  it("scales the per-row enrichment with the bound, not the id list", async () => {
    installDb();

    await listSessionsByArtifactIds(
      ORGANIZATION_ID,
      sessionIds(HEAVY_SESSION_COUNT),
      AGENT_COMPONENT_DETAIL_SESSIONS_TAB_MAX_ROWS
    );

    expect(mocks.loadListTranscriptVerdicts.mock.calls[0][1]).toHaveLength(
      AGENT_COMPONENT_DETAIL_SESSIONS_TAB_MAX_ROWS
    );
  });

  it("leaves a light component untouched — every session still travels", async () => {
    installDb();

    const items = await listSessionsByArtifactIds(
      ORGANIZATION_ID,
      sessionIds(LIGHT_SESSION_COUNT),
      AGENT_COMPONENT_DETAIL_SESSIONS_TAB_MAX_ROWS
    );

    expect(items).toHaveLength(LIGHT_SESSION_COUNT);
    expect(mocks.loadListTranscriptVerdicts.mock.calls[0][1]).toHaveLength(
      LIGHT_SESSION_COUNT
    );
  });

  it("stays unbounded when no limit is supplied", async () => {
    installDb();

    const items = await listSessionsByArtifactIds(
      ORGANIZATION_ID,
      sessionIds(HEAVY_SESSION_COUNT)
    );

    expect(items).toHaveLength(HEAVY_SESSION_COUNT);
    expect(orderedIdRead().sql).not.toContain("LIMIT");
  });

  it("floors a degenerate limit at one row rather than inverting to unbounded", async () => {
    installDb();

    const items = await listSessionsByArtifactIds(
      ORGANIZATION_ID,
      sessionIds(HEAVY_SESSION_COUNT),
      0
    );

    expect(items).toHaveLength(1);
  });
});
