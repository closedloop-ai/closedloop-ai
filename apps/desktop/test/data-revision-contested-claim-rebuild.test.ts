import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { runDataRevisionRebuild } from "../src/main/collectors/engine/data-revision-rebuild.js";
import { effectiveDataRevision } from "../src/main/collectors/engine/effective-data-revision.js";
import { openTestDb } from "./agent-db-test-utils.js";
import {
  fakeCollector,
  makePopulatedSession,
} from "./normalized-session-test-utils.js";

const SEALED_AT_REVISION = 77;
const SID = "iss5105-sealed-contest";
const CALL_ID = "toolu_sealed_call";
const PROVIDER_ID = "toolu_sealed_prov";
const CHILD_PROVIDER_CLAIM = "agent-sealprov";
const CHILD_TRANSCRIPT_CLAIM = "agent-sealtranscript";
const WINNER_AGENT_ID = `${SID}-parser-sub-${CHILD_PROVIDER_CLAIM}`;
const FALLBACK_AGENT_ID = `${SID}-sub-${CALL_ID}`;

type InvocationRow = {
  external_invocation_id: string;
  agent_id: string | null;
  provider_tool_use_id: string | null;
};

function contestedChild(id: string, claim: string) {
  return {
    id,
    name: `contesting ${id}`,
    type: "general-purpose",
    task: "contested work",
    startedAt: "2026-06-07T10:00:30.000Z",
    endedAt: "2026-06-07T10:00:40.000Z",
    metadata: { spawnedByToolUseId: claim },
  };
}

function repro() {
  return makePopulatedSession({
    sessionId: SID,
    subagents: [
      contestedChild(CHILD_PROVIDER_CLAIM, PROVIDER_ID),
      contestedChild(CHILD_TRANSCRIPT_CLAIM, CALL_ID),
    ],
    toolUses: [
      {
        name: "Agent",
        timestamp: "2026-06-07T10:00:30.000Z",
        id: CALL_ID,
        providerToolUseId: PROVIDER_ID,
        input: { prompt: "contested", subagent_type: "general-purpose" },
        resultTimestamp: "2026-06-07T10:00:40.000Z",
      },
    ],
  });
}

test("a session sealed at revision 77 with the contested claim re-derives onto the fallback row", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss5105-sealed-"));
  const db = await openTestDb(dir);
  try {
    await db.importer.importSession(repro(), "claude");
    await seedPreFixContestedClaim(db);
    await db.run(
      "UPDATE sessions SET data_revision = $1, status = 'inactive' WHERE id = $2",
      SEALED_AT_REVISION,
      SID
    );
    assert.deepEqual(
      await delegationAnchoredInvocations(db),
      [
        {
          external_invocation_id: `subagent:${CHILD_PROVIDER_CLAIM}`,
          agent_id: WINNER_AGENT_ID,
          provider_tool_use_id: PROVIDER_ID,
        },
      ],
      "precondition: the sealed state hands the delegation to a contested child"
    );

    const result = await runDataRevisionRebuild({
      collectors: [
        fakeCollector("claude", {
          sources: [`/fake/${SID}.jsonl`],
          parse: () => Promise.resolve([repro()]),
          sessionIdForSource: () => SID,
        }),
      ],
      db,
    });
    assert.equal(
      result.rebuilt,
      1,
      "the sealed session was selected and rebuilt"
    );

    const revisionRows = await db.prisma.client.$queryRawUnsafe<
      { data_revision: number | bigint }[]
    >("SELECT data_revision FROM sessions WHERE id = $1", SID);
    assert.equal(
      Number(revisionRows[0]?.data_revision),
      effectiveDataRevision(),
      "the rebuild sealed the session at the current revision"
    );

    assert.deepEqual(await delegationAnchoredInvocations(db), [
      {
        external_invocation_id: `subagent:${PROVIDER_ID}`,
        agent_id: FALLBACK_AGENT_ID,
        provider_tool_use_id: PROVIDER_ID,
      },
    ]);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("a transcript-less session is still selected by the bump and seals on the fallback attribution", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss5105-nosource-"));
  const db = await openTestDb(dir);
  try {
    await db.importer.importSession(repro(), "claude");
    await seedPreFixContestedClaim(db);
    await db.run(
      "UPDATE sessions SET data_revision = $1, status = 'inactive' WHERE id = $2",
      SEALED_AT_REVISION,
      SID
    );

    const result = await runDataRevisionRebuild({
      collectors: [fakeCollector("claude", { sources: [] })],
      db,
      useStoredComponentInvocationRebuild: true,
    });
    assert.equal(result.missingSource, 1, "the bridge, not a reparse, ran");

    assert.deepEqual(await delegationAnchoredInvocations(db), [
      {
        external_invocation_id: `subagent:${FALLBACK_AGENT_ID}`,
        agent_id: FALLBACK_AGENT_ID,
        provider_tool_use_id: PROVIDER_ID,
      },
    ]);

    const revisionRows = await db.prisma.client.$queryRawUnsafe<
      { data_revision: number | bigint }[]
    >("SELECT data_revision FROM sessions WHERE id = $1", SID);
    assert.equal(
      Number(revisionRows[0]?.data_revision),
      effectiveDataRevision(),
      "sealing is honest: the attribution was corrected before the stamp"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

async function delegationAnchoredInvocations(
  db: Awaited<ReturnType<typeof openTestDb>>
): Promise<InvocationRow[]> {
  return await db.prisma.client.$queryRawUnsafe<InvocationRow[]>(
    `SELECT external_invocation_id, agent_id, provider_tool_use_id
       FROM agent_component_invocations
      WHERE session_id = $1 AND external_invocation_id LIKE 'subagent:%'
        AND provider_tool_use_id IS NOT NULL
      ORDER BY external_invocation_id`,
    SID
  );
}

async function seedPreFixContestedClaim(
  db: Awaited<ReturnType<typeof openTestDb>>
): Promise<void> {
  await db.run(
    `DELETE FROM agent_component_invocations
      WHERE session_id = $1 AND external_invocation_id = $2`,
    SID,
    `subagent:${PROVIDER_ID}`
  );
  await db.run(
    `UPDATE agent_component_invocations
        SET provider_tool_use_id = $1
      WHERE session_id = $2 AND external_invocation_id = $3`,
    PROVIDER_ID,
    SID,
    `subagent:${CHILD_PROVIDER_CLAIM}`
  );
}
