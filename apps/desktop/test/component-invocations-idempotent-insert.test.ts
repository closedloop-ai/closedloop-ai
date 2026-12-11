import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  AgentComponentInvocationAnchorKind,
  AgentComponentInvocationAttributionStatus,
  AgentComponentInvocationEvidenceClass,
  AgentComponentInvocationKind,
  AgentComponentInvocationRelationship,
  AgentComponentInvocationUsageMeasurement,
} from "@repo/api/src/types/agent-component-invocation";
import { describe, test } from "vitest";
import type { AgentComponentInvocationCandidate } from "../src/main/database/component-invocation-row-writer.js";
import {
  insertInvocationRows,
  mergeInvocationRowsByExternalId,
} from "../src/main/database/component-invocation-row-writer.js";
import { deriveAgentComponentInvocationCandidates } from "../src/main/database/component-invocations.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { makeSession } from "./normalized-session-test-utils.js";
import { ROLLUP_OPTS } from "./rollup-options-test-utils.js";

const NOW = "2026-07-22T17:00:00.000Z";
const MAIN_AGENT_ID = "main-agent";
const REPORT = ROLLUP_OPTS.log;
const ONE_REFUSED_ROW = /on 1 row\(s\)/;

type Db = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

function openDb(dir: string): Promise<Db> {
  return openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.sqlite"),
    detectBillingMode: () => "metered_api",
    now: () => NOW,
  });
}

function toolSession(sessionId: string): ReturnType<typeof makeSession> {
  return makeSession({
    sessionId,
    startedAt: NOW,
    endedAt: "2026-07-22T17:05:00.000Z",
    toolUses: [
      {
        id: "toolu_read_1",
        providerToolUseId: "toolu_read_1",
        name: "Read",
        kind: "builtin",
        timestamp: "2026-07-22T17:00:01.000Z",
      },
    ],
  });
}

function invocationRows(
  db: Db,
  sessionId: string
): Promise<
  { external_invocation_id: string; component_key: string; sequence: number }[]
> {
  return db.prisma.client.$queryRawUnsafe<
    {
      external_invocation_id: string;
      component_key: string;
      sequence: number;
    }[]
  >(
    `SELECT external_invocation_id, component_key, sequence
       FROM agent_component_invocations
      WHERE session_id = $1
      ORDER BY sequence`,
    sessionId
  );
}

describe("FEA-4160 idempotent component_invocations insert", () => {
  test("a batch with a duplicate external_invocation_id imports without throwing", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aci-4160-dup-"));
    const db = await openDb(dir);
    try {
      const sessionId = "session-4160-dup-batch";
      await db.importer.importSession(toolSession(sessionId), "claude");
      await db.run(
        "DELETE FROM agent_component_invocations WHERE session_id = $1",
        sessionId
      );

      const candidates = deriveAgentComponentInvocationCandidates(
        toolSession(sessionId),
        MAIN_AGENT_ID,
        NOW
      );
      assert.equal(candidates.length, 1);
      const original = candidates[0];
      assert.ok(original);
      const duplicate = {
        ...original,
        componentKey: "second-collision",
        agentId: null,
        parentAgentId: null,
        localComponentId: null,
        localComponentVersionId: null,
        sequence: 1,
      };
      const primary = {
        ...original,
        agentId: null,
        parentAgentId: null,
        localComponentId: null,
        localComponentVersionId: null,
      };

      await db.prisma.write((client) =>
        insertInvocationRows(client, sessionId, [primary, duplicate], REPORT)
      );

      const rows = await invocationRows(db, sessionId);
      assert.equal(rows.length, 1);
      assert.equal(
        rows[0]?.external_invocation_id,
        original.externalInvocationId
      );
      assert.equal(rows[0]?.component_key, original.componentKey);
      assert.equal(rows[0]?.sequence, 0);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("re-running the same batch (DELETE+insert re-import) is idempotent via ON CONFLICT", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aci-4160-reinsert-"));
    const db = await openDb(dir);
    try {
      const sessionId = "session-4160-reinsert";
      await db.importer.importSession(toolSession(sessionId), "claude");
      await db.run(
        "DELETE FROM agent_component_invocations WHERE session_id = $1",
        sessionId
      );

      const candidates = deriveAgentComponentInvocationCandidates(
        toolSession(sessionId),
        MAIN_AGENT_ID,
        NOW
      ).map((candidate) => ({
        ...candidate,
        agentId: null,
        parentAgentId: null,
        localComponentId: null,
        localComponentVersionId: null,
      }));

      await db.prisma.write((client) =>
        insertInvocationRows(client, sessionId, candidates, REPORT)
      );
      const first = await invocationRows(db, sessionId);
      assert.equal(first.length, 1);

      await db.prisma.write((client) =>
        insertInvocationRows(client, sessionId, candidates, REPORT)
      );
      const second = await invocationRows(db, sessionId);
      assert.deepEqual(second, first);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("re-importing a session through the importer is idempotent", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aci-4160-reimport-"));
    const db = await openDb(dir);
    try {
      const sessionId = "session-4160-reimport";
      const session = toolSession(sessionId);
      const first = await db.importer.importSession(session, "claude");
      assert.equal(first.incomplete, undefined);
      const before = await invocationRows(db, sessionId);
      assert.equal(before.length, 1);

      const second = await db.importer.importSession(session, "claude");
      assert.equal(second.incomplete, undefined);
      const after = await invocationRows(db, sessionId);
      assert.deepEqual(after, before);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("re-importing a session through the importer against its own prior evidence stays contained and does not abort the following session", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aci-4160-contained-"));
    const db = await openDb(dir);
    try {
      const poisonId = "session-4160-poison";
      const session = toolSession(poisonId);
      const firstResult = await db.importer.importSession(session, "claude");
      assert.equal(firstResult.incomplete, undefined);
      const persisted = await invocationRows(db, poisonId);
      assert.equal(persisted.length, 1);

      const secondResult = await db.importer.importSession(session, "claude");
      assert.equal(secondResult.incomplete, undefined);
      const afterPoison = await invocationRows(db, poisonId);
      assert.deepEqual(afterPoison, persisted);

      const nextId = "session-4160-next";
      const next = await db.importer.importSession(
        toolSession(nextId),
        "claude"
      );
      assert.equal(next.incomplete, undefined);
      assert.equal((await invocationRows(db, nextId)).length, 1);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("mergeInvocationRowsByExternalId preserves the stronger-evidence candidate on a remap collision", () => {
    const base = baseTestCandidate({
      externalInvocationId: "remapped-id",
      componentKey: "weak-key",
      evidenceClass: AgentComponentInvocationEvidenceClass.PackMembership,
      model: "claude-weak",
      inputTokens: 11,
      outputTokens: 12,
      cacheReadTokens: 13,
      cacheWriteTokens: 14,
      usageMeasurement: AgentComponentInvocationUsageMeasurement.Measured,
      attributionSource: null,
    });
    const stronger = baseTestCandidate({
      externalInvocationId: "remapped-id",
      componentKey: "strong-key",
      evidenceClass: AgentComponentInvocationEvidenceClass.TranscriptSnapshot,
      definitionHash: "hash-strong",
      definitionContent: "# strong definition",
      model: "claude-strong",
      inputTokens: 41,
      outputTokens: 42,
      cacheReadTokens: 43,
      cacheWriteTokens: 44,
      usageMeasurement: AgentComponentInvocationUsageMeasurement.Measured,
      attributionSource: null,
    });

    const merged = mergeInvocationRowsByExternalId([base, stronger]);

    assert.equal(merged.length, 1);
    const survivor = merged[0];
    assert.ok(survivor);
    assert.equal(survivor.componentKey, "strong-key");
    assert.equal(
      survivor.evidenceClass,
      AgentComponentInvocationEvidenceClass.TranscriptSnapshot
    );
    assert.equal(survivor.definitionHash, "hash-strong");
    assert.equal(survivor.definitionContent, "# strong definition");
    assert.equal(survivor.sequence, 0);
    assert.equal(survivor.model, "claude-strong");
    assert.equal(survivor.inputTokens, 41);
    assert.equal(survivor.outputTokens, 42);
    assert.equal(survivor.cacheReadTokens, 43);
    assert.equal(survivor.cacheWriteTokens, 44);
    assert.equal(
      survivor.usageMeasurement,
      AgentComponentInvocationUsageMeasurement.Measured
    );
  });

  test("mergeInvocationRowsByExternalId keeps first-wins when the collision is equal-or-weaker evidence", () => {
    const primary = baseTestCandidate({
      externalInvocationId: "remapped-id",
      componentKey: "primary-key",
      evidenceClass: AgentComponentInvocationEvidenceClass.TranscriptSnapshot,
      definitionHash: "hash-primary",
      model: "claude-primary",
      inputTokens: 41,
      usageMeasurement: AgentComponentInvocationUsageMeasurement.Measured,
      attributionSource: null,
    });
    const weaker = baseTestCandidate({
      externalInvocationId: "remapped-id",
      componentKey: "weaker-key",
      evidenceClass: AgentComponentInvocationEvidenceClass.PackMembership,
      model: "claude-weaker",
      inputTokens: 11,
      usageMeasurement: AgentComponentInvocationUsageMeasurement.Measured,
      attributionSource: null,
    });

    const merged = mergeInvocationRowsByExternalId([primary, weaker]);

    assert.equal(merged.length, 1);
    assert.equal(merged[0]?.componentKey, "primary-key");
    assert.equal(merged[0]?.definitionHash, "hash-primary");
    assert.equal(merged[0]?.model, "claude-primary");
    assert.equal(merged[0]?.inputTokens, 41);
  });

  test("an inadmissible findings pair is written as NULL/NULL, not stored", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aci-10725-findings-"));
    const db = await openDb(dir);
    try {
      const sessionId = "session-10725-findings";
      await db.importer.importSession(toolSession(sessionId), "claude");
      await db.run(
        "DELETE FROM agent_component_invocations WHERE session_id = $1",
        sessionId
      );

      const inadmissible = [
        { findingsEmitted: 10, findingsInvalidated: null },
        { findingsEmitted: null, findingsInvalidated: 3 },
        { findingsEmitted: 2, findingsInvalidated: 3 },
        { findingsEmitted: 1.5, findingsInvalidated: 0 },
      ];
      for (const pair of inadmissible) {
        await db.prisma.write((client) =>
          insertInvocationRows(
            client,
            sessionId,
            [
              baseTestCandidate({
                externalInvocationId: "bad-pair",
                sequence: 0,
                ...pair,
              }),
              baseTestCandidate({
                externalInvocationId: "good-pair",
                sequence: 1,
                findingsEmitted: 4,
                findingsInvalidated: 1,
              }),
            ],
            REPORT
          )
        );

        const stored = await findingsRows(db, sessionId);
        const bad = stored.find(
          (row) => row.external_invocation_id === "bad-pair"
        );
        const good = stored.find(
          (row) => row.external_invocation_id === "good-pair"
        );
        assert.equal(bad?.findings_emitted, null, JSON.stringify(pair));
        assert.equal(bad?.findings_invalidated, null, JSON.stringify(pair));
        assert.equal(Number(good?.findings_emitted), 4);
        assert.equal(Number(good?.findings_invalidated), 1);
      }
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("reports the refused findings pair instead of losing it in NULL", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aci-10725-refusal-"));
    const db = await openDb(dir);
    try {
      const sessionId = "session-10725-refusal";
      await db.importer.importSession(toolSession(sessionId), "claude");
      await db.run(
        "DELETE FROM agent_component_invocations WHERE session_id = $1",
        sessionId
      );
      const lines: string[] = [];

      await db.prisma.write((client) =>
        insertInvocationRows(
          client,
          sessionId,
          [
            baseTestCandidate({
              externalInvocationId: "bad-pair",
              sequence: 0,
              findingsEmitted: 2,
              findingsInvalidated: 3,
            }),
            baseTestCandidate({
              externalInvocationId: "good-pair",
              sequence: 1,
              findingsEmitted: 4,
              findingsInvalidated: 1,
            }),
            baseTestCandidate({
              externalInvocationId: "never-measured",
              sequence: 2,
            }),
          ],
          (message) => lines.push(message)
        )
      );

      const refusals = lines.filter((line) =>
        line.includes("withheld a findings funnel")
      );
      assert.equal(refusals.length, 1, JSON.stringify(lines));
      assert.match(refusals[0], ONE_REFUSED_ROW);
      assert.ok(refusals[0].includes(sessionId));
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

function findingsRows(
  db: Db,
  sessionId: string
): Promise<
  {
    external_invocation_id: string;
    findings_emitted: bigint | null;
    findings_invalidated: bigint | null;
  }[]
> {
  return db.prisma.client.$queryRawUnsafe(
    `SELECT external_invocation_id, findings_emitted, findings_invalidated
       FROM agent_component_invocations
      WHERE session_id = $1
      ORDER BY sequence`,
    sessionId
  );
}

function baseTestCandidate(
  overrides: Partial<AgentComponentInvocationCandidate> &
    Pick<AgentComponentInvocationCandidate, "externalInvocationId">
): AgentComponentInvocationCandidate {
  return {
    externalSourceId: null,
    childSessionId: null,
    estimatedCost: null,
    footprintTokens: null,
    agentId: null,
    parentAgentId: null,
    componentKind: AgentComponentInvocationKind.Tool,
    componentKey: "component",
    rawName: "Read",
    normalizedName: "Read",
    relationship: AgentComponentInvocationRelationship.Direct,
    invokedAt: NOW,
    sourceOrder: 0,
    sequence: 0,
    anchorKind: AgentComponentInvocationAnchorKind.Timestamp,
    anchorValue: "anchor",
    providerToolUseId: null,
    attributionStatus: AgentComponentInvocationAttributionStatus.Matched,
    evidenceClass: AgentComponentInvocationEvidenceClass.PackMembership,
    evidencePointer: null,
    definitionHash: null,
    normalizerContractVersion: null,
    definitionContent: null,
    localComponentId: null,
    localComponentVersionId: null,
    gitBranch: null,
    repositoryFullName: null,
    succeeded: null,
    model: null,
    inputTokens: null,
    outputTokens: null,
    cacheReadTokens: null,
    cacheWriteTokens: null,
    usageMeasurement: null,
    linesAdded: null,
    linesRemoved: null,
    findingsEmitted: null,
    findingsInvalidated: null,
    findingsDisposition: null,
    attributionSource: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}
