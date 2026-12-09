import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ComponentResolvedState } from "@repo/api/src/types/agent-component";
import {
  AgentComponentInvocationAnchorKind,
  AgentComponentInvocationAttributionStatus,
  AgentComponentInvocationEvidenceClass,
  AgentComponentInvocationKind,
  AgentComponentInvocationRelationship,
} from "@repo/api/src/types/agent-component-invocation";
import { NormalizedDefinitionKind } from "@repo/lib/harness/types";
import { describe, test } from "vitest";
import type { AgentComponentInvocationCandidate } from "../src/main/database/component-invocation-row-writer.js";
import { repointSkillInvokedCommandCandidates } from "../src/main/database/component-invocation-skill-repoint.js";
import { EVENT_INSERT_PARAM_CAP } from "../src/main/database/db-constants.js";
import type { Prisma } from "../src/main/database/generated/client.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { staleRebuildFromStoredRows } from "./helpers/stored-rebuild.js";
import { makeSession } from "./normalized-session-test-utils.js";

const NOW = "2026-08-05T17:00:00.000Z";
const SQLITE_VARIABLE_FLOOR = 999;
const INVOKED_AT = "2026-08-05T17:00:01.000Z";
const SKILL_KEY = "prune-tests";
const SLASH_KEY = "/prune-tests";

type Db = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

describe("ISS-5260 slash-invoked skill resolves to ONE Skill record", () => {
  test("an unpaired slash invocation of a resolved skill mints no Command record", async () => {
    await withDb("aci-repoint-one-record-", async (db) => {
      await insertResolvedSkill(db, SKILL_KEY);
      await db.importer.importSession(
        unpairedSlashSession("session-repoint-one", 1),
        "claude"
      );

      assert.deepEqual(
        await invocationKeys(db, "session-repoint-one", Kind.Command),
        []
      );
      assert.deepEqual(await componentKeys(db, Kind.Command), []);
      assert.deepEqual(
        await usageKeys(db, "session-repoint-one", Kind.Command),
        []
      );
      assert.deepEqual(
        await invocationKeys(db, "session-repoint-one", Kind.Skill),
        [SKILL_KEY]
      );
      assert.deepEqual(await usageKeys(db, "session-repoint-one", Kind.Skill), [
        SKILL_KEY,
      ]);
    });
  });

  test("a genuine command with no same-named skill still produces a Command record", async () => {
    await withDb("aci-repoint-genuine-", async (db) => {
      await insertResolvedSkill(db, SKILL_KEY);
      await db.importer.importSession(
        makeSession({
          sessionId: "session-genuine-command",
          startedAt: NOW,
          endedAt: "2026-08-05T17:05:00.000Z",
          messages: [{ role: "human", timestamp: INVOKED_AT, text: "/deploy" }],
          slashCommands: [{ name: "/deploy", timestamp: INVOKED_AT }],
        }),
        "claude"
      );

      assert.deepEqual(
        await invocationKeys(db, "session-genuine-command", Kind.Command),
        ["/deploy"]
      );
      assert.deepEqual(await componentKeys(db, Kind.Command), ["/deploy"]);
      assert.deepEqual(
        await usageKeys(db, "session-genuine-command", Kind.Command),
        ["/deploy"]
      );
    });
  });

  test("a vouched command sharing a skill's bare name keeps both records", async () => {
    await withDb("aci-repoint-vouched-", async (db) => {
      await insertResolvedSkill(db, "deploy");
      await insertCommandComponent(db, "/deploy", "# Deploy the thing");
      await db.importer.importSession(
        makeSession({
          sessionId: "session-vouched",
          startedAt: NOW,
          endedAt: "2026-08-05T17:05:00.000Z",
          messages: [{ role: "human", timestamp: INVOKED_AT, text: "/deploy" }],
          slashCommands: [{ name: "/deploy", timestamp: INVOKED_AT }],
        }),
        "claude"
      );

      assert.deepEqual(
        await invocationKeys(db, "session-vouched", Kind.Command),
        ["/deploy"]
      );
      assert.deepEqual(await componentKeys(db, Kind.Command), ["/deploy"]);
    });
  });

  test("an UNRESOLVED command carrying its own definition text still vouches", async () => {
    await withDb("aci-repoint-content-vouch-", async (db) => {
      await insertResolvedSkill(db, "deploy");
      await insertUnresolvedCommandWithContent(db, "/deploy", "# Deploy it");
      await db.importer.importSession(
        makeSession({
          endedAt: "2026-08-05T17:05:00.000Z",
          messages: [{ role: "human", text: "/deploy", timestamp: INVOKED_AT }],
          sessionId: "session-content-vouched",
          slashCommands: [{ name: "/deploy", timestamp: INVOKED_AT }],
          startedAt: NOW,
        }),
        "claude"
      );

      assert.deepEqual(
        await invocationKeys(db, "session-content-vouched", Kind.Command),
        ["/deploy"]
      );
    });
  });

  test("a double-slashed command with a resolving snapshot is never folded", async () => {
    await withDb("aci-repoint-slashrun-", async (db) => {
      await insertResolvedSkill(db, "deploy");
      await db.importer.importSession(
        makeSession({
          endedAt: "2026-08-05T17:05:00.000Z",
          messages: [
            { role: "human", text: "//deploy", timestamp: INVOKED_AT },
          ],
          sessionId: "session-slash-run",
          slashCommands: [
            {
              definitionSnapshot: {
                capturedAt: INVOKED_AT,
                content: "---\nname: deploy\n---\nShip it.\n",
                kind: NormalizedDefinitionKind.Command,
                normalizedName: "//deploy",
                rawName: "//deploy",
              },
              name: "//deploy",
              timestamp: INVOKED_AT,
            },
          ],
          startedAt: NOW,
        }),
        "claude"
      );

      assert.deepEqual(
        await invocationKeys(db, "session-slash-run", Kind.Command),
        ["/deploy"]
      );
      assert.deepEqual(
        await invocationKeys(db, "session-slash-run", Kind.Skill),
        []
      );
    });
  });

  test("an UNRESOLVED same-named skill does not absorb the slash invocation", async () => {
    await withDb("aci-repoint-unresolved-", async (db) => {
      await insertSkillComponent(
        db,
        SKILL_KEY,
        ComponentResolvedState.Unresolved
      );
      await db.importer.importSession(
        unpairedSlashSession("session-unresolved-skill", 1),
        "claude"
      );

      assert.deepEqual(
        await invocationKeys(db, "session-unresolved-skill", Kind.Command),
        [SLASH_KEY]
      );
    });
  });
});

describe("ISS-5260 inventory read stays inside the SQLite bind budget", () => {
  test("distinct slash keys above the boundary are read within the bind cap", async () => {
    await withDb("aci-repoint-bind-floor-", async (db) => {
      const distinctNames = 600;
      assert.ok(distinctNames * 2 + 3 > SQLITE_VARIABLE_FLOOR);
      await insertResolvedSkill(db, SKILL_KEY);
      const candidates = slashCommandCandidates(distinctNames);
      const bindCounts: number[] = [];
      const tx: Pick<Prisma.TransactionClient, "$queryRawUnsafe"> = {
        $queryRawUnsafe: (sql, ...params) => {
          bindCounts.push(params.length);
          return db.prisma.client.$queryRawUnsafe(sql, ...params);
        },
      };

      const repointed = await repointSkillInvokedCommandCandidates(
        tx,
        candidates
      );

      assert.ok(bindCounts.length > 1, "the read must have been chunked");
      for (const count of bindCounts) {
        assert.ok(
          count <= EVENT_INSERT_PARAM_CAP,
          `statement bound ${count} parameters, above the ${EVENT_INSERT_PARAM_CAP} cap`
        );
      }
      assert.deepEqual(repointed, [SLASH_KEY]);
      const skillCandidates = candidates.filter(
        (candidate) => candidate.componentKind === Kind.Skill
      );
      assert.deepEqual(
        skillCandidates.map((candidate) => candidate.componentKey),
        [SKILL_KEY]
      );
      assert.equal(
        candidates.filter(
          (candidate) => candidate.componentKind === Kind.Command
        ).length,
        distinctNames - 1
      );
    });
  });

  test("a session with far more distinct slash keys than the bind floor imports", async () => {
    await withDb("aci-repoint-bind-floor-import-", async (db) => {
      const distinctNames = 600;
      await insertResolvedSkill(db, SKILL_KEY);

      await db.importer.importSession(
        manyDistinctSlashSession("session-bind-floor", distinctNames),
        "claude"
      );

      assert.deepEqual(
        await invocationKeys(db, "session-bind-floor", Kind.Skill),
        [SKILL_KEY]
      );
      const commandKeys = await invocationKeys(
        db,
        "session-bind-floor",
        Kind.Command
      );
      assert.equal(commandKeys.length, distinctNames - 1);
      assert.ok(!commandKeys.includes(SLASH_KEY));
    });
  });
});

describe("ISS-5260 rollups reconcile with no double-count", () => {
  test("three unpaired slash invocations roll up as three Skill invocations", async () => {
    await withDb("aci-repoint-rollup-", async (db) => {
      await insertResolvedSkill(db, SKILL_KEY);
      await db.importer.importSession(
        unpairedSlashSession("session-rollup", 3),
        "claude"
      );

      assert.equal(
        (await invocationKeys(db, "session-rollup", Kind.Skill)).length,
        3
      );
      assert.deepEqual(
        await invocationKeys(db, "session-rollup", Kind.Command),
        []
      );
      assert.deepEqual(await usageRollup(db, "session-rollup"), [
        { componentKey: SKILL_KEY, componentKind: Kind.Skill, invocations: 3 },
      ]);
    });
  });

  test("two paired plus one unpaired slash invocation still total three", async () => {
    await withDb("aci-repoint-mixed-", async (db) => {
      await insertResolvedSkill(db, SKILL_KEY);
      await db.importer.importSession(mixedPairingSession(), "claude");

      assert.deepEqual(
        await invocationKeys(db, "session-mixed", Kind.Command),
        []
      );
      assert.equal(
        (await invocationKeys(db, "session-mixed", Kind.Skill)).length,
        3
      );
      assert.deepEqual(await usageRollup(db, "session-mixed"), [
        { componentKey: SKILL_KEY, componentKind: Kind.Skill, invocations: 3 },
      ]);
    });
  });
});

describe("ISS-5260 stored-row rebuild converges on the same set", () => {
  test("the stored-row rebuild re-points the unpaired slash invocation too", async () => {
    await withDb("aci-repoint-stored-", async (db) => {
      await insertResolvedSkill(db, SKILL_KEY);
      await db.importer.importSession(
        unpairedSlashSession("session-stored-repoint", 1),
        "claude"
      );

      const rebuilt = await staleRebuildFromStoredRows(
        db,
        "session-stored-repoint"
      );

      assert.equal(rebuilt.rebuilt, true);
      assert.deepEqual(
        await invocationKeys(db, "session-stored-repoint", Kind.Command),
        []
      );
      assert.deepEqual(await componentKeys(db, Kind.Command), []);
      assert.deepEqual(
        await invocationKeys(db, "session-stored-repoint", Kind.Skill),
        [SKILL_KEY]
      );
    });
  });
});

const Kind = AgentComponentInvocationKind;

async function withDb(
  prefix: string,
  body: (db: Db) => Promise<void>
): Promise<void> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.sqlite"),
    detectBillingMode: () => "metered_api",
    now: () => NOW,
  });
  try {
    await body(db);
  } finally {
    await db.close();
    await rm(dir, { force: true, recursive: true });
  }
}

function unpairedSlashSession(
  sessionId: string,
  count: number
): ReturnType<typeof makeSession> {
  const timestamps = Array.from({ length: count }, (_, index) =>
    new Date(Date.parse(INVOKED_AT) + index * 60_000).toISOString()
  );
  return makeSession({
    endedAt: "2026-08-05T17:30:00.000Z",
    messages: timestamps.map((timestamp) => ({
      role: "human" as const,
      text: SLASH_KEY,
      timestamp,
    })),
    sessionId,
    slashCommands: timestamps.map((timestamp) => ({
      name: SLASH_KEY,
      timestamp,
    })),
    startedAt: NOW,
  });
}

function slashCommandCandidates(
  count: number
): AgentComponentInvocationCandidate[] {
  const names = [
    SLASH_KEY,
    ...Array.from(
      { length: count - 1 },
      (_, index) => `/bulk-command-${index}`
    ),
  ];
  return names.map((name, index) => ({
    agentId: null,
    anchorKind: AgentComponentInvocationAnchorKind.UserTurn,
    anchorValue: INVOKED_AT,
    attributionStatus: AgentComponentInvocationAttributionStatus.Unresolved,
    cacheReadTokens: null,
    cacheWriteTokens: null,
    footprintTokens: null,
    estimatedCost: null,
    childSessionId: null,
    componentKey: name,
    componentKind: Kind.Command,
    createdAt: NOW,
    definitionContent: null,
    definitionHash: null,
    evidenceClass: AgentComponentInvocationEvidenceClass.None,
    evidencePointer: null,
    externalInvocationId: `inv-bulk-${index}`,
    externalSourceId: null,
    gitBranch: null,
    inputTokens: null,
    invokedAt: INVOKED_AT,
    localComponentId: null,
    localComponentVersionId: null,
    model: null,
    normalizedName: name,
    normalizerContractVersion: null,
    outputTokens: null,
    parentAgentId: null,
    providerToolUseId: null,
    rawName: name,
    relationship: AgentComponentInvocationRelationship.Direct,
    repositoryFullName: null,
    sequence: index,
    sourceOrder: index,
    succeeded: null,
    updatedAt: NOW,
    usageMeasurement: null,
    linesAdded: null,
    linesRemoved: null,
    findingsEmitted: null,
    findingsInvalidated: null,
    findingsDisposition: null,
    attributionSource: null,
  }));
}

function manyDistinctSlashSession(
  sessionId: string,
  count: number
): ReturnType<typeof makeSession> {
  const names = [
    SLASH_KEY,
    ...Array.from(
      { length: count - 1 },
      (_, index) => `/bulk-command-${index}`
    ),
  ];
  const entries = names.map((name, index) => ({
    name,
    timestamp: new Date(Date.parse(INVOKED_AT) + index * 1000).toISOString(),
  }));
  return makeSession({
    endedAt: "2026-08-05T18:30:00.000Z",
    messages: entries.map((entry) => ({
      role: "human" as const,
      text: entry.name,
      timestamp: entry.timestamp,
    })),
    sessionId,
    slashCommands: entries,
    startedAt: NOW,
  });
}

function mixedPairingSession(): ReturnType<typeof makeSession> {
  const timestamps = Array.from({ length: 3 }, (_, index) =>
    new Date(Date.parse(INVOKED_AT) + index * 60_000).toISOString()
  );
  const paired = timestamps.slice(0, 2);
  return makeSession({
    endedAt: "2026-08-05T17:30:00.000Z",
    messages: timestamps.map((timestamp) => ({
      role: "human" as const,
      text: SLASH_KEY,
      timestamp,
    })),
    sessionId: "session-mixed",
    skills: paired.map((timestamp, index) => ({
      name: SKILL_KEY,
      providerToolUseId: `toolu_prune_${index}`,
      timestamp,
    })),
    slashCommands: timestamps.map((timestamp) => ({
      name: SLASH_KEY,
      timestamp,
    })),
    startedAt: NOW,
    toolUses: paired.map((timestamp, index) => ({
      id: `toolu_prune_${index}`,
      kind: "harness" as const,
      name: "Skill",
      providerToolUseId: `toolu_prune_${index}`,
      skillName: SKILL_KEY,
      timestamp,
    })),
  });
}

function insertResolvedSkill(db: Db, componentKey: string): Promise<unknown> {
  return insertSkillComponent(
    db,
    componentKey,
    ComponentResolvedState.Resolved
  );
}

function insertSkillComponent(
  db: Db,
  componentKey: string,
  resolvedState: ComponentResolvedState
): Promise<unknown> {
  return db.run(
    `INSERT INTO agent_components
       (id, component_kind, external_id, component_key, resolved_state,
        content, first_seen_at, last_seen_at)
     VALUES ($1, $2, $3, $3, $4, $5, $6, $6)`,
    `component-skill-${componentKey}`,
    Kind.Skill,
    componentKey,
    resolvedState,
    resolvedState === ComponentResolvedState.Resolved
      ? `---\nname: ${componentKey}\n---\nDo the thing.\n`
      : null,
    NOW
  );
}

function insertCommandComponent(
  db: Db,
  componentKey: string,
  content: string
): Promise<unknown> {
  return db.run(
    `INSERT INTO agent_components
       (id, component_kind, external_id, component_key, resolved_state,
        content, first_seen_at, last_seen_at)
     VALUES ($1, $2, $3, $3, $4, $5, $6, $6)`,
    `component-command-${componentKey}`,
    Kind.Command,
    componentKey,
    ComponentResolvedState.Resolved,
    content,
    NOW
  );
}

function insertUnresolvedCommandWithContent(
  db: Db,
  componentKey: string,
  content: string
): Promise<unknown> {
  return db.run(
    `INSERT INTO agent_components
       (id, component_kind, external_id, component_key, resolved_state,
        content, first_seen_at, last_seen_at)
     VALUES ($1, $2, $3, $3, $4, $5, $6, $6)`,
    `component-command-unresolved-${componentKey}`,
    Kind.Command,
    componentKey,
    ComponentResolvedState.Unresolved,
    content,
    NOW
  );
}

function invocationKeys(
  db: Db,
  sessionId: string,
  componentKind: string
): Promise<string[]> {
  return db.prisma.client
    .$queryRawUnsafe<{ component_key: string }[]>(
      `SELECT component_key
         FROM agent_component_invocations
        WHERE session_id = $1 AND component_kind = $2
        ORDER BY component_key`,
      sessionId,
      componentKind
    )
    .then((rows) => rows.map((row) => row.component_key));
}

function componentKeys(db: Db, componentKind: string): Promise<string[]> {
  return db.prisma.client
    .$queryRawUnsafe<{ component_key: string }[]>(
      `SELECT component_key
         FROM agent_components
        WHERE component_kind = $1
        ORDER BY component_key`,
      componentKind
    )
    .then((rows) => rows.map((row) => row.component_key));
}

function usageKeys(
  db: Db,
  sessionId: string,
  componentKind: string
): Promise<string[]> {
  return db.prisma.client
    .$queryRawUnsafe<{ component_key: string }[]>(
      `SELECT component_key
         FROM agent_component_session_usage
        WHERE session_id = $1 AND component_kind = $2
        ORDER BY component_key`,
      sessionId,
      componentKind
    )
    .then((rows) => rows.map((row) => row.component_key));
}

function usageRollup(
  db: Db,
  sessionId: string
): Promise<
  Array<{ componentKey: string; componentKind: string; invocations: number }>
> {
  return db.prisma.client
    .$queryRawUnsafe<
      { component_key: string; component_kind: string; invocations: number }[]
    >(
      `SELECT component_kind, component_key, SUM(invocations) AS invocations
         FROM agent_component_session_usage
        WHERE session_id = $1
        GROUP BY component_kind, component_key
        ORDER BY component_kind, component_key`,
      sessionId
    )
    .then((rows) =>
      rows.map((row) => ({
        componentKey: row.component_key,
        componentKind: row.component_kind,
        invocations: Number(row.invocations),
      }))
    );
}
