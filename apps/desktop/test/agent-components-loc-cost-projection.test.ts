import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  AgentComponentKind,
  AgentComponentSortDir,
  AgentComponentSortKey,
} from "@repo/api/src/types/agent-component";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { afterEach, expect, test, vi } from "vitest";
import { createSessionAttributionResolverCache } from "../src/main/agent-sync/agent-session-attribution.js";
import { resetAttributionPathMemo } from "../src/main/agent-sync/attribution-path-memo.js";
import { agentComponentsPageDataLocal } from "../src/main/dashboard/agent-components-page-data-local.js";
import { resolveSyncAttributions } from "../src/main/database/sync-attribution-resolution.js";
import { createSqliteSessionSyncSource } from "../src/main/database/sync-source.js";
import { sessionLocCost } from "../src/main/session/session-loc-cost.js";
import { sumTokenUsage } from "../src/main/session/session-usage-totals.js";
import { getSharedAgentSessionLocCostByIds } from "../src/main/session/shared-agent-sessions-api.js";
import {
  insertComponent,
  insertUsage,
} from "./agent-components-test-fixtures.js";
import { initGitRepoWithOrigin } from "./attribution-test-helpers.js";
import { openTestPrisma } from "./prisma-test-utils.js";

vi.mock("../src/main/database/sync-attribution-resolution.js", { spy: true });

afterEach(() => {
  vi.clearAllMocks();
  resetAttributionPathMemo();
});

test("Agents LOC/cost matches full hydration without reading session histories", async () => {
  const statements: string[] = [];
  const fixture = await openTestPrisma(undefined, {
    onStatement: (statement) => statements.push(statement.sql),
  });
  try {
    const ids = [
      "priced",
      "zero",
      "unknown",
      "tokens-only",
      "corrupt",
      "authoritative",
      "partial",
      "baseline",
    ];
    await fixture.prisma.write(async (writer) => {
      for (const [index, id] of ids.entries()) {
        await writer.session.create({
          data: {
            id,
            status: SESSION_STATUS.INACTIVE,
            startedAt: AT,
            updatedAt: AT,
            endedAt: AT,
            repoFullName: "example/project",
            metadata: JSON.stringify({
              diffStats: { linesAdded: index + 10, linesRemoved: index },
              messages: [
                { role: "human", text: "Unused history".repeat(4096) },
              ],
              tokenSeries: ["Unused series".repeat(4096)],
            }),
          },
        });
        await writer.$executeRawUnsafe(
          "INSERT INTO events (id, session_id, event_type, summary, created_at) VALUES (?, ?, ?, ?, ?)",
          `${id}-event`,
          id,
          "PostToolUse",
          "Unused event".repeat(4096),
          AT
        );
        await writer.$executeRawUnsafe(
          "INSERT INTO token_events (session_id, model, created_at, input_tokens, output_tokens) VALUES (?, ?, ?, ?, ?)",
          id,
          "unknown-model",
          AT,
          100,
          20
        );
      }
      for (const [id, cost] of [
        ["priced", 8],
        ["zero", 0],
        ["unknown", null],
      ] as const) {
        await writer.sessionAnalytics.create({
          data: { sessionId: id, estCost: cost },
        });
      }
      await writer.$executeRawUnsafe(
        "INSERT INTO token_usage (session_id, model, input_tokens, output_tokens, cost_usd_estimated, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        "tokens-only",
        "unknown-model",
        100,
        20,
        2.5,
        AT
      );
      await writer.session.update({
        where: { id: "corrupt" },
        data: { metadata: "{broken" },
      });
      await writer.session.update({
        where: { id: "zero" },
        data: { repoFullName: null },
      });
      for (const id of ["authoritative", "partial"]) {
        await writer.sessionAnalytics.create({
          data: { sessionId: id, estCost: null },
        });
        await writer.session.update({
          where: { id },
          data: { costUsdEstimated: 12 },
        });
        await writer.$executeRawUnsafe(
          "INSERT INTO token_usage (session_id, model, input_tokens, cost_usd_estimated, created_at) VALUES (?, ?, ?, ?, ?)",
          id,
          "priced-model",
          100,
          2,
          AT
        );
      }
      await writer.$executeRawUnsafe(
        "INSERT INTO token_usage (session_id, model, input_tokens, cost_usd_estimated, created_at) VALUES (?, ?, ?, ?, ?)",
        "partial",
        "unpriced-model",
        100,
        null,
        AT
      );
      await writer.$executeRawUnsafe(
        `INSERT INTO token_usage (
          session_id, model, input_tokens, output_tokens,
          cache_read_tokens, cache_write_tokens, baseline_input, baseline_output,
          baseline_cache_read, baseline_cache_write, cache_write_1h_tokens,
          cost_usd_estimated, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        "baseline",
        "claude-sonnet-4-20250514",
        100,
        20,
        30,
        40,
        50,
        10,
        15,
        20,
        12,
        null,
        AT
      );
      await writer.artifact.create({
        data: {
          id: "branch",
          identityKey: "example/project:feature/agents",
          kind: "branch",
          repoFullName: "example/project",
          branchName: "feature/agents",
          createdAt: AT,
          lastSeenAt: AT,
        },
      });
      for (const id of ["priced", "zero"]) {
        await writer.sessionArtifactLink.create({
          data: {
            id: `${id}-link`,
            sessionId: id,
            artifactId: "branch",
            method: "git_push",
            relation: "created",
            evidence: JSON.stringify({
              unused: "Unused evidence".repeat(4096),
            }),
            extractorVersion: 1,
            observedAt: AT,
            createdAt: AT,
          },
        });
      }
    });
    const source = createSqliteSessionSyncSource(fixture.prisma);
    const full = await source.loadSyncedSessions(
      ids,
      createSessionAttributionResolverCache(),
      {
        omitEventData: true,
        readOnly: true,
      }
    );
    const expected = new Map(
      full.map((session) => [
        session.externalSessionId,
        sessionLocCost(session, sumTokenUsage(session)),
      ])
    );
    expect(expected.get("priced")).toMatchObject({
      loc: 10,
      cost: 8,
      costMeasured: true,
      branch: "feature/agents",
    });
    expect(expected.get("zero")).toMatchObject({ cost: 0, costMeasured: true });
    expect(expected.get("unknown")?.costMeasured).toBe(false);
    expect(expected.get("tokens-only")).toMatchObject({
      cost: 2.5,
      costMeasured: true,
    });
    expect(expected.get("authoritative")).toMatchObject({
      cost: 12,
      costMeasured: true,
    });
    expect(expected.get("partial")).toMatchObject({
      cost: 2.0005,
      costMeasured: false,
    });
    expect(expected.get("baseline")?.cost).toBeGreaterThan(0);
    expect(expected.get("baseline")?.costMeasured).toBe(true);
    expect(expected.get("zero")?.repositoryFullName).toBe("example/project");
    statements.length = 0;
    const actual = await getSharedAgentSessionLocCostByIds(source, [
      ...ids,
      "missing",
      " ",
    ]);
    expect(actual).toEqual(expected);
    expect(statements.filter((sql) => HISTORY_READ.test(sql))).toEqual([]);
    expect(statements.some((sql) => COMPACT_DIFF_READ.test(sql))).toBe(true);
    expect(statements.filter((sql) => LINK_EVIDENCE_READ.test(sql))).toEqual(
      []
    );
    expect(structuredClone([...actual])).toEqual([...expected]);
    await insertComponent(fixture.prisma, {
      id: "compact-agent",
      key: "compact-agent",
      externalId: "compact-agent",
      kind: AgentComponentKind.Subagent,
    });
    await insertUsage(fixture.prisma, {
      sessionId: "priced",
      key: "compact-agent",
      kind: AgentComponentKind.Subagent,
      invocations: 1,
      agentComponentId: "compact-agent",
    });
    statements.length = 0;
    const page = await agentComponentsPageDataLocal(
      fixture.prisma,
      {
        filters: {
          kinds: [],
          collaborators: [],
          sources: [],
          harnesses: [],
          search: "",
        },
        sortBy: AgentComponentSortKey.Name,
        sortDir: AgentComponentSortDir.Asc,
        page: 0,
        pageSize: 50,
        honestSource: false,
        dedupePluginRollups: true,
      },
      null,
      source
    );
    expect(page.filteredTotal).toBe(1);
    expect(page.items[0]?.name).toBe("compact-agent");
    expect(statements.filter((sql) => HISTORY_READ.test(sql))).toEqual([]);
    expect(statements.some((sql) => COMPACT_DIFF_READ.test(sql))).toBe(true);
  } finally {
    await fixture.close();
  }
});

test("compact LOC/cost follows all id chunks and preserves caller order", async () => {
  const statements: string[] = [];
  const fixture = await openTestPrisma(undefined, {
    onStatement: (statement) => statements.push(statement.sql),
  });
  try {
    const ids = Array.from({ length: 203 }, (_, index) => `session-${index}`);
    await fixture.prisma.write((writer) =>
      writer.session.createMany({
        data: ids.map((id, index) => ({
          id,
          cwd: `loc-cost-fixtures/missing/${id}`,
          status: SESSION_STATUS.INACTIVE,
          startedAt: AT,
          updatedAt: AT,
          metadata: JSON.stringify({ diffStats: { linesAdded: index + 1 } }),
        })),
      })
    );
    statements.length = 0;
    const source = createSqliteSessionSyncSource(fixture.prisma);
    const result = await getSharedAgentSessionLocCostByIds(source, [
      ...ids,
      ids[0] ?? "",
    ]);
    expect([...result.keys()]).toEqual(ids);
    expect(result.get("session-202")?.loc).toBe(203);
    expect(
      statements.filter((sql) => COMPACT_DIFF_READ.test(sql))
    ).toHaveLength(2);
    expect(statements.filter((sql) => HISTORY_READ.test(sql))).toEqual([]);
    const cacheSizes = vi
      .mocked(resolveSyncAttributions)
      .mock.calls.map(([, cache]) => [
        cache.attributionByCwd.size,
        cache.repoFullNameByPath.size,
      ]);
    expect(cacheSizes).toEqual([
      [200, 200],
      [3, 3],
    ]);
  } finally {
    await fixture.close();
  }
});

test("compact LOC/cost preserves live repository attribution after worktree removal", async () => {
  const worktree = await mkdtemp(
    path.join(os.tmpdir(), "agents-loc-cost-repo-")
  );
  const fixture = await openTestPrisma();
  try {
    initGitRepoWithOrigin(worktree, "example/live-repo");
    await fixture.prisma.write((writer) =>
      writer.session.create({
        data: {
          id: "live-repo",
          cwd: worktree,
          status: SESSION_STATUS.INACTIVE,
          startedAt: AT,
          updatedAt: AT,
          metadata: JSON.stringify({ diffStats: { linesAdded: 10 } }),
        },
      })
    );
    const source = createSqliteSessionSyncSource(fixture.prisma);
    const first = await getSharedAgentSessionLocCostByIds(source, [
      "live-repo",
    ]);
    expect(first.get("live-repo")?.repositoryFullName).toBe(
      "example/live-repo"
    );
    const stored = await fixture.prisma.read((reader) =>
      reader.session.findUnique({
        where: { id: "live-repo" },
        select: { repoFullName: true },
      })
    );
    expect(stored?.repoFullName).toBe("example/live-repo");
    await rm(worktree, { recursive: true, force: true });
    resetAttributionPathMemo();
    const afterRemoval = await getSharedAgentSessionLocCostByIds(source, [
      "live-repo",
    ]);
    expect(afterRemoval).toEqual(first);
  } finally {
    await fixture.close();
    await rm(worktree, { recursive: true, force: true });
  }
});

test.each([
  '{"diffStats":{"linesAdded":1},"diffStats":{"linesAdded":7,"linesRemoved":4}}',
  '{"diffStats":{"linesAdded":1},"diffStats":null}',
  '{"diffStats":{"linesAdded":1},"diffStats":"not an object"}',
  String.raw`{"diffStats":{"linesAdded":1},"\u0064iffStats":{"linesAdded":7}}`,
])(
  "compact metadata preserves JSON.parse duplicate-key precedence: %s",
  async (metadata) => {
    const fixture = await openTestPrisma();
    try {
      await fixture.prisma.write((writer) =>
        writer.session.create({
          data: {
            id: "duplicate",
            status: SESSION_STATUS.INACTIVE,
            startedAt: AT,
            updatedAt: AT,
            metadata,
          },
        })
      );
      const source = createSqliteSessionSyncSource(fixture.prisma);
      const full = await source.loadSyncedSessions(
        ["duplicate"],
        createSessionAttributionResolverCache(),
        { omitEventData: true, readOnly: true }
      );
      const session = full[0];
      expect(session).toBeDefined();
      if (!session) {
        throw new Error("Missing duplicate-key fixture session");
      }
      const actual = await getSharedAgentSessionLocCostByIds(source, [
        "duplicate",
      ]);
      expect(actual.get("duplicate")).toEqual(
        sessionLocCost(session, sumTokenUsage(session))
      );
    } finally {
      await fixture.close();
    }
  }
);

const AT = "2026-06-01T00:00:00.000Z";
const HISTORY_READ =
  /\b(?:FROM|JOIN)\s+["`]?((?:events|token_events|agents|session_activity_segments))\b/i;
const COMPACT_DIFF_READ = /json_each\s*\(\s*metadata\s*\)/i;
const LINK_EVIDENCE_READ = /\bsal\.evidence\b/i;
