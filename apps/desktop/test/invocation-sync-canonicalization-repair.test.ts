import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { computeDefinitionHash } from "@repo/api/src/definition-fingerprint";
import type { AgentComponentInvocationSyncPart } from "@repo/api/src/types/agent-component-invocation";
import {
  AgentComponentInvocationEvidenceClass,
  AgentComponentInvocationKind,
  agentComponentInvocationGenerationHashPreimage,
  agentComponentInvocationSyncPartHashPreimage,
} from "@repo/api/src/types/agent-component-invocation";
import { agentComponentInvocationSyncPartSchema } from "@repo/api/src/types/agent-component-invocation-schema";
import { SYNTHETIC_GITHUB_TOKEN } from "@repo/lib/security/synthetic-secrets.test-helpers";
import { describe, test } from "vitest";
import {
  AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
  AgentComponentInvocationSyncLocalError,
} from "../src/main/agent-sync/agent-component-invocation-sync-constants.js";
import {
  INVOCATION_SYNC_CANONICALIZATION_REVISION,
  INVOCATION_SYNC_CANONICALIZATION_SESSION_ID,
  repairInvocationSyncCanonicalization,
} from "../src/main/database/invocation-sync-canonicalization-repair.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { OutboxStatus } from "../src/shared/sync-lane-contract.js";
import { makeSession } from "./normalized-session-test-utils.js";

const NOW = "2026-07-22T17:00:00.000Z";
const ENDED_AT = "2026-07-22T17:05:00.000Z";
const DUPLICATE_INVOCATION_ID = /duplicate invocation id/;
const COULD_NOT_BE_REHASHED = /could not be rehashed/;

type Db = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

function openDb(dir: string): Promise<Db> {
  return openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.sqlite"),
    detectBillingMode: () => "metered_api",
    now: () => NOW,
  });
}

type OutboxRow = {
  external_generation_id: string;
  part_index: number;
  part_hash: string;
  payload: unknown;
  status: string;
  last_error: string | null;
  created_at: string;
};

function partOf(payload: unknown): AgentComponentInvocationSyncPart {
  return (
    typeof payload === "string" ? JSON.parse(payload) : payload
  ) as AgentComponentInvocationSyncPart;
}

function readTemplateRows(db: Db, sessionId: string): Promise<OutboxRow[]> {
  return db.prisma.client.$queryRawUnsafe<OutboxRow[]>(
    `SELECT external_generation_id, part_index, part_hash, payload, status,
            last_error, created_at
       FROM agent_component_invocation_sync_outbox
      WHERE source_key = $1 AND external_session_id = $2
      ORDER BY part_index ASC`,
    AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
    sessionId
  );
}

function cloudAcceptsPartHash(payload: unknown): boolean {
  const parsed = agentComponentInvocationSyncPartSchema.safeParse(
    partOf(payload)
  );
  if (!parsed.success) {
    return false;
  }
  const { partHash, ...withoutHash } = parsed.data;
  return (
    createHash("sha256")
      .update(agentComponentInvocationSyncPartHashPreimage(withoutHash))
      .digest("hex") === partHash
  );
}

async function persistPaddedLegacyPart(
  db: Db,
  sessionId: string,
  padItems: (
    items: AgentComponentInvocationSyncPart["items"]
  ) => AgentComponentInvocationSyncPart["items"] = padSourceSessionId
): Promise<{ legacyGenerationId: string; legacyPartHash: string }> {
  const [row] = await readTemplateRows(db, sessionId);
  if (!row) {
    throw new Error("fixture must have produced a template part");
  }
  const part = partOf(row.payload);
  const items = padItems(part.items);
  const legacyGenerationId = createHash("sha256")
    .update(
      agentComponentInvocationGenerationHashPreimage({
        externalSessionId: part.externalSessionId,
        items,
      })
    )
    .digest("hex");
  const padded: AgentComponentInvocationSyncPart = {
    ...part,
    externalGenerationId: legacyGenerationId,
    items,
  };
  const { partHash: _partHash, ...withoutHash } = padded;
  const legacyPartHash = createHash("sha256")
    .update(agentComponentInvocationSyncPartHashPreimage(withoutHash))
    .digest("hex");
  const legacyPayload = JSON.stringify({ ...padded, partHash: legacyPartHash });
  await db.prisma.write(async (client) => {
    await client.$executeRawUnsafe(
      `UPDATE agent_component_invocation_sync_outbox
          SET payload = $1, part_hash = $2, external_generation_id = $3
        WHERE source_key = $4 AND external_session_id = $5
          AND part_index = $6`,
      legacyPayload,
      legacyPartHash,
      legacyGenerationId,
      AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
      sessionId,
      row.part_index
    );
    await client.$executeRawUnsafe(
      `UPDATE agent_component_invocation_sync_cursors
          SET external_generation_id = $1
        WHERE source_key = $2 AND external_session_id = $3`,
      legacyGenerationId,
      AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
      sessionId
    );
  });
  return { legacyGenerationId, legacyPartHash };
}

function padSourceSessionId(
  items: AgentComponentInvocationSyncPart["items"]
): AgentComponentInvocationSyncPart["items"] {
  const [first, ...rest] = items;
  if (!first) {
    throw new Error("fixture part must carry an item");
  }
  return [
    { ...first, sourceSessionId: `  ${first.sourceSessionId}  ` },
    ...rest,
  ];
}

function collideAfterTrim(
  items: AgentComponentInvocationSyncPart["items"]
): AgentComponentInvocationSyncPart["items"] {
  const [first, second, ...rest] = items;
  if (!(first && second)) {
    throw new Error("fixture must carry two items");
  }
  return [
    { ...first, externalInvocationId: "toolu_collide" },
    { ...second, externalInvocationId: "  toolu_collide  " },
    ...rest,
  ];
}

const DELIVERY_TARGET_ID = "compute-target-canon";
const DELIVERY_SOURCE_KEY = `${AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY}:${DELIVERY_TARGET_ID}`;

async function cloneToDeliveryTarget(db: Db, sessionId: string): Promise<void> {
  await db.prisma.write(async (client) => {
    await client.$executeRawUnsafe(
      `INSERT INTO agent_component_invocation_sync_outbox
         (source_key, external_session_id, external_generation_id, part_index,
          part_count, part_hash, source_updated_at, data_revision,
          source_sequence, payload, status, attempt_count, next_attempt_at,
          last_error, created_at, updated_at)
       SELECT $1, external_session_id, external_generation_id, part_index,
              part_count, part_hash, source_updated_at, data_revision,
              source_sequence, payload, $2, 5, NULL, $3, created_at, updated_at
         FROM agent_component_invocation_sync_outbox
        WHERE source_key = $4 AND external_session_id = $5`,
      DELIVERY_SOURCE_KEY,
      OutboxStatus.DeadLettered,
      "validation_failed",
      AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
      sessionId
    );
    await client.$executeRawUnsafe(
      `INSERT INTO agent_component_invocation_sync_cursors
         (source_key, external_session_id, external_generation_id,
          source_sequence, updated_at)
       SELECT $1, external_session_id, external_generation_id, source_sequence,
              updated_at
         FROM agent_component_invocation_sync_cursors
        WHERE source_key = $2 AND external_session_id = $3`,
      DELIVERY_SOURCE_KEY,
      AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
      sessionId
    );
  });
}

function readDeliveryRows(db: Db, sessionId: string): Promise<OutboxRow[]> {
  return db.prisma.client.$queryRawUnsafe<OutboxRow[]>(
    `SELECT external_generation_id, part_index, part_hash, payload, status,
            last_error, created_at
       FROM agent_component_invocation_sync_outbox
      WHERE source_key = $1 AND external_session_id = $2`,
    DELIVERY_SOURCE_KEY,
    sessionId
  );
}

async function readCursorSequences(
  db: Db,
  sessionId: string
): Promise<{ template: number; target: number }> {
  const rows = await db.prisma.client.$queryRawUnsafe<
    { source_key: string; source_sequence: number }[]
  >(
    `SELECT source_key, source_sequence
       FROM agent_component_invocation_sync_cursors
      WHERE external_session_id = $1`,
    sessionId
  );
  const sequenceFor = (key: string): number =>
    Number(
      rows.find((row) => row.source_key === key)?.source_sequence ?? Number.NaN
    );
  return {
    template: sequenceFor(AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY),
    target: sequenceFor(DELIVERY_SOURCE_KEY),
  };
}

function importOneToolSession(db: Db, sessionId: string) {
  return db.importer.importSession(
    makeSession({
      sessionId,
      startedAt: NOW,
      endedAt: ENDED_AT,
      toolUses: [{ id: "toolu_repair_0", name: "Read", timestamp: NOW }],
    }),
    "claude"
  );
}

function importTwoToolSession(db: Db, sessionId: string) {
  return db.importer.importSession(
    makeSession({
      sessionId,
      startedAt: NOW,
      endedAt: ENDED_AT,
      toolUses: [
        { id: "toolu_repair_0", name: "Read", timestamp: NOW },
        {
          id: "toolu_repair_1",
          name: "Read",
          timestamp: "2026-07-22T17:00:01.000Z",
        },
      ],
    }),
    "claude"
  );
}

function deadLetterTemplateRows(db: Db, sessionId: string): Promise<unknown> {
  return db.prisma.write((client) =>
    client.$executeRawUnsafe(
      `UPDATE agent_component_invocation_sync_outbox
          SET status = $1, last_error = $2
        WHERE source_key = $3 AND external_session_id = $4`,
      OutboxStatus.DeadLettered,
      AgentComponentInvocationSyncLocalError.InvalidPersistedPayload,
      AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
      sessionId
    )
  );
}

describe("ISS-6889 canonicalization repair of already-persisted parts", () => {
  test("a padded part persisted by the old build is unverifiable, then repaired", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aci-canon-repair-"));
    const db = await openDb(dir);
    try {
      const sessionId = "session-canon-repair";
      await importOneToolSession(db, sessionId);
      const { legacyGenerationId, legacyPartHash } =
        await persistPaddedLegacyPart(db, sessionId);

      const [before] = await readTemplateRows(db, sessionId);
      assert.ok(before);
      assert.equal(cloudAcceptsPartHash(before.payload), false);

      const result = await repairInvocationSyncCanonicalization(db.prisma);

      assert.deepEqual(result, { inspected: 1, repaired: 1, unrepairable: 0 });
      const [after] = await readTemplateRows(db, sessionId);
      assert.ok(after);
      assert.equal(cloudAcceptsPartHash(after.payload), true);
      assert.notEqual(after.part_hash, legacyPartHash);
      assert.notEqual(after.external_generation_id, legacyGenerationId);
      assert.equal(after.status, OutboxStatus.Pending);
      assert.equal(after.created_at, before.created_at);
      assert.equal(partOf(after.payload).partHash, after.part_hash);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("the superseded delivery row is retired and the template can re-promote", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aci-canon-delivery-"));
    const db = await openDb(dir);
    try {
      const sessionId = "session-canon-delivery";
      await importOneToolSession(db, sessionId);
      const { legacyGenerationId } = await persistPaddedLegacyPart(
        db,
        sessionId
      );
      await cloneToDeliveryTarget(db, sessionId);

      const beforeSequences = await readCursorSequences(db, sessionId);
      const result = await repairInvocationSyncCanonicalization(db.prisma);
      const afterSequences = await readCursorSequences(db, sessionId);

      assert.deepEqual(result, { inspected: 1, repaired: 1, unrepairable: 0 });
      assert.deepEqual(await readDeliveryRows(db, sessionId), []);
      assert.ok(afterSequences.template > beforeSequences.template);
      assert.ok(afterSequences.template > afterSequences.target);
      const [repaired] = await readTemplateRows(db, sessionId);
      assert.ok(repaired);
      assert.notEqual(repaired.external_generation_id, legacyGenerationId);
      assert.equal(
        partOf(repaired.payload).sourceSequence,
        afterSequences.template
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("an already-canonical part is inspected and left byte-identical", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aci-canon-noop-"));
    const db = await openDb(dir);
    try {
      const sessionId = "session-canon-noop";
      await importOneToolSession(db, sessionId);
      const before = await readTemplateRows(db, sessionId);
      assert.ok(before.length > 0);
      assert.equal(cloudAcceptsPartHash(before[0]?.payload), true);

      const result = await repairInvocationSyncCanonicalization(db.prisma);

      assert.deepEqual(result, { inspected: 1, repaired: 0, unrepairable: 0 });
      assert.deepEqual(await readTemplateRows(db, sessionId), before);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("the repair runs once per store and is a no-op afterwards", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aci-canon-once-"));
    const db = await openDb(dir);
    try {
      const sessionId = "session-canon-once";
      await importOneToolSession(db, sessionId);
      await persistPaddedLegacyPart(db, sessionId);

      const first = await repairInvocationSyncCanonicalization(db.prisma);
      const repaired = await readTemplateRows(db, sessionId);
      const second = await repairInvocationSyncCanonicalization(db.prisma);

      assert.deepEqual(first, { inspected: 1, repaired: 1, unrepairable: 0 });
      assert.equal(second, null);
      assert.deepEqual(await readTemplateRows(db, sessionId), repaired);
      const sentinel = await db.prisma.client.$queryRawUnsafe<
        { source_sequence: number }[]
      >(
        `SELECT source_sequence FROM agent_component_invocation_sync_cursors
          WHERE source_key = $1 AND external_session_id = $2`,
        AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
        INVOCATION_SYNC_CANONICALIZATION_SESSION_ID
      );
      assert.equal(
        Number(sentinel[0]?.source_sequence),
        INVOCATION_SYNC_CANONICALIZATION_REVISION
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("ISS-6910 the repair reaches, or reports, the stranded population", () => {
  test("a padded template that was ITSELF parked is repaired and re-pended", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aci-canon-parked-"));
    const db = await openDb(dir);
    try {
      const sessionId = "session-canon-parked";
      await importOneToolSession(db, sessionId);
      const { legacyGenerationId } = await persistPaddedLegacyPart(
        db,
        sessionId
      );
      await cloneToDeliveryTarget(db, sessionId);
      await deadLetterTemplateRows(db, sessionId);

      const result = await repairInvocationSyncCanonicalization(db.prisma);

      assert.deepEqual(result, { inspected: 1, repaired: 1, unrepairable: 0 });
      const [repaired] = await readTemplateRows(db, sessionId);
      assert.ok(repaired);
      assert.equal(repaired.status, OutboxStatus.Pending);
      assert.equal(repaired.last_error, null);
      assert.notEqual(repaired.external_generation_id, legacyGenerationId);
      assert.equal(cloudAcceptsPartHash(repaired.payload), true);
      assert.deepEqual(await readDeliveryRows(db, sessionId), []);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a generation that cannot be rehashed is counted, not reported healthy", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aci-canon-collide-"));
    const db = await openDb(dir);
    try {
      const sessionId = "session-canon-collide";
      await importTwoToolSession(db, sessionId);
      const { legacyGenerationId } = await persistPaddedLegacyPart(
        db,
        sessionId,
        collideAfterTrim
      );
      await cloneToDeliveryTarget(db, sessionId);

      const logged: string[] = [];
      const result = await repairInvocationSyncCanonicalization(
        db.prisma,
        (message) => logged.push(message)
      );

      assert.deepEqual(result, { inspected: 1, repaired: 0, unrepairable: 1 });
      assert.equal(logged.length, 1);
      assert.match(logged[0] ?? "", COULD_NOT_BE_REHASHED);
      const [untouched] = await readTemplateRows(db, sessionId);
      assert.ok(untouched);
      assert.equal(untouched.external_generation_id, legacyGenerationId);
      const stranded = await readDeliveryRows(db, sessionId);
      assert.equal(stranded.length, 1);
      assert.equal(stranded[0]?.status, OutboxStatus.DeadLettered);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a healthy store reports no unrepairable generations and logs nothing", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aci-canon-quiet-"));
    const db = await openDb(dir);
    try {
      await importOneToolSession(db, "session-canon-quiet");

      const logged: string[] = [];
      const result = await repairInvocationSyncCanonicalization(
        db.prisma,
        (message) => logged.push(message)
      );

      assert.deepEqual(result, { inspected: 1, repaired: 0, unrepairable: 0 });
      assert.deepEqual(logged, []);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("the second run changes nothing it did not already change", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aci-canon-idem-"));
    const db = await openDb(dir);
    try {
      const repairable = "session-canon-idem-a";
      const collided = "session-canon-idem-b";
      await importOneToolSession(db, repairable);
      await persistPaddedLegacyPart(db, repairable);
      await cloneToDeliveryTarget(db, repairable);
      await deadLetterTemplateRows(db, repairable);
      await importTwoToolSession(db, collided);
      await persistPaddedLegacyPart(db, collided, collideAfterTrim);

      const first = await repairInvocationSyncCanonicalization(db.prisma);
      const afterFirst = await readTemplateRows(db, repairable);
      const collidedAfterFirst = await readTemplateRows(db, collided);
      const second = await repairInvocationSyncCanonicalization(db.prisma);

      assert.deepEqual(first, { inspected: 2, repaired: 1, unrepairable: 1 });
      assert.equal(second, null);
      assert.deepEqual(await readTemplateRows(db, repairable), afterFirst);
      assert.deepEqual(
        await readTemplateRows(db, collided),
        collidedAfterFirst
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a store already repaired at revision 1 is swept again", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aci-canon-rev1-"));
    const db = await openDb(dir);
    try {
      const sessionId = "session-canon-rev1";
      await importOneToolSession(db, sessionId);
      await persistPaddedLegacyPart(db, sessionId);
      await cloneToDeliveryTarget(db, sessionId);
      await deadLetterTemplateRows(db, sessionId);
      await db.prisma.write((client) =>
        client.$executeRawUnsafe(
          `INSERT INTO agent_component_invocation_sync_cursors
             (source_key, external_session_id, external_generation_id,
              source_sequence, updated_at)
           VALUES ($1, $2, $2, 1, $3)`,
          AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
          INVOCATION_SYNC_CANONICALIZATION_SESSION_ID,
          NOW
        )
      );

      const result = await repairInvocationSyncCanonicalization(db.prisma);

      assert.deepEqual(result, { inspected: 1, repaired: 1, unrepairable: 0 });
      assert.deepEqual(await readDeliveryRows(db, sessionId), []);
      const [repaired] = await readTemplateRows(db, sessionId);
      assert.ok(repaired);
      assert.equal(cloudAcceptsPartHash(repaired.payload), true);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a template this build cannot read is counted, not mistaken for settled", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aci-canon-unreadable-"));
    const db = await openDb(dir);
    try {
      const sessionId = "session-canon-unreadable";
      await importOneToolSession(db, sessionId);
      await cloneToDeliveryTarget(db, sessionId);
      await db.prisma.write((client) =>
        client.$executeRawUnsafe(
          `UPDATE agent_component_invocation_sync_outbox
              SET payload = $1
            WHERE source_key = $2 AND external_session_id = $3`,
          JSON.stringify({ protocolVersion: 9999, items: [] }),
          AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
          sessionId
        )
      );

      const logged: string[] = [];
      const result = await repairInvocationSyncCanonicalization(
        db.prisma,
        (message) => logged.push(message)
      );

      assert.deepEqual(result, { inspected: 0, repaired: 0, unrepairable: 1 });
      assert.equal(logged.length, 1);
      assert.match(logged[0] ?? "", COULD_NOT_BE_REHASHED);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a mixed parseable and unreadable part set is unusable as a whole", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aci-canon-mixed-"));
    const db = await openDb(dir);
    try {
      const sessionId = "session-canon-mixed";
      await importOneToolSession(db, sessionId);
      await db.prisma.write((client) =>
        client.$executeRawUnsafe(
          `INSERT INTO agent_component_invocation_sync_outbox
             (source_key, external_session_id, external_generation_id,
              part_index, part_count, part_hash, source_updated_at,
              data_revision, source_sequence, payload, status, attempt_count,
              next_attempt_at, last_error, created_at, updated_at)
           SELECT source_key, external_session_id, external_generation_id,
                  part_index + 1, part_count, part_hash, source_updated_at,
                  data_revision, source_sequence, $3, status, attempt_count,
                  next_attempt_at, last_error, created_at, updated_at
             FROM agent_component_invocation_sync_outbox
            WHERE source_key = $1 AND external_session_id = $2`,
          AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
          sessionId,
          JSON.stringify({ protocolVersion: 9999, items: [] })
        )
      );
      const before = await readTemplateRows(db, sessionId);

      const result = await repairInvocationSyncCanonicalization(db.prisma);

      assert.deepEqual(result, {
        inspected: 0,
        repaired: 0,
        unrepairable: 1,
      });
      assert.deepEqual(
        await readTemplateRows(db, sessionId),
        before,
        "the repair must not rebuild from only the parseable survivor"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("an incomplete part run is unusable rather than rehashed", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aci-canon-incomplete-"));
    const db = await openDb(dir);
    try {
      const sessionId = "session-canon-incomplete";
      await importOneToolSession(db, sessionId);
      const [row] = await readTemplateRows(db, sessionId);
      assert.ok(row);
      const incomplete = { ...partOf(row.payload), partCount: 2 };
      await db.prisma.write((client) =>
        client.$executeRawUnsafe(
          `UPDATE agent_component_invocation_sync_outbox
              SET part_count = 2, payload = $3
            WHERE source_key = $1 AND external_session_id = $2`,
          AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
          sessionId,
          JSON.stringify(incomplete)
        )
      );
      const before = await readTemplateRows(db, sessionId);

      const result = await repairInvocationSyncCanonicalization(db.prisma);

      assert.deepEqual(result, {
        inspected: 0,
        repaired: 0,
        unrepairable: 1,
      });
      assert.deepEqual(await readTemplateRows(db, sessionId), before);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a malformed repair sentinel re-arms the current pass", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aci-canon-sentinel-"));
    const db = await openDb(dir);
    try {
      await importOneToolSession(db, "session-canon-sentinel");
      await db.prisma.write((client) =>
        client.$executeRawUnsafe(
          `INSERT INTO agent_component_invocation_sync_cursors
             (source_key, external_session_id, external_generation_id,
              source_sequence, updated_at)
           VALUES ($1, $2, $2, $3, $4)`,
          AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
          INVOCATION_SYNC_CANONICALIZATION_SESSION_ID,
          -1,
          NOW
        )
      );

      const result = await repairInvocationSyncCanonicalization(db.prisma);

      assert.deepEqual(result, {
        inspected: 1,
        repaired: 0,
        unrepairable: 0,
      });
      const sentinel = await db.prisma.client.$queryRawUnsafe<
        { source_sequence: unknown }[]
      >(
        `SELECT source_sequence FROM agent_component_invocation_sync_cursors
          WHERE source_key = $1 AND external_session_id = $2`,
        AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
        INVOCATION_SYNC_CANONICALIZATION_SESSION_ID
      );
      assert.equal(
        Number(sentinel[0]?.source_sequence),
        INVOCATION_SYNC_CANONICALIZATION_REVISION
      );
      assert.equal(await repairInvocationSyncCanonicalization(db.prisma), null);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("the promotion step actually runs the repair and carries its log", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aci-canon-wiring-"));
    const logged: string[] = [];
    const db = await openSqliteAgentDatabase({
      dataDir: path.join(dir, "agent-dashboard.sqlite"),
      detectBillingMode: () => "metered_api",
      now: () => NOW,
      log: (message: string) => logged.push(message),
    });
    try {
      const sessionId = "session-canon-wiring";
      await importTwoToolSession(db, sessionId);
      await persistPaddedLegacyPart(db, sessionId, collideAfterTrim);

      await db.syncSource.prepareInvocationSyncTarget?.(
        DELIVERY_SOURCE_KEY,
        AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
        10
      );

      assert.equal(
        logged.filter((message) => COULD_NOT_BE_REHASHED.test(message)).length,
        1
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a locally-recorded undeliverable generation is neither touched nor counted", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aci-canon-recorded-"));
    const db = await openDb(dir);
    try {
      const sessionId = "session-canon-recorded";
      await db.importer.importSession(
        makeSession({
          sessionId,
          startedAt: NOW,
          endedAt: ENDED_AT,
          toolUses: [
            { id: "toolu_dupe", name: "Read", timestamp: NOW },
            {
              id: "  toolu_dupe  ",
              name: "Read",
              timestamp: "2026-07-22T17:00:01.000Z",
            },
          ],
        }),
        "claude"
      );
      const before = await readTemplateRows(db, sessionId);
      assert.equal(before.length, 1);
      assert.equal(before[0]?.status, OutboxStatus.DeadLettered);

      const logged: string[] = [];
      const result = await repairInvocationSyncCanonicalization(
        db.prisma,
        (message) => logged.push(message)
      );

      assert.deepEqual(result, { inspected: 0, repaired: 0, unrepairable: 0 });
      assert.deepEqual(logged, []);
      assert.deepEqual(await readTemplateRows(db, sessionId), before);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("ISS-6889 post-trim id collision is a recorded outcome, not an abort", () => {
  test("an import whose ids collide only after trimming still commits", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aci-collision-"));
    const db = await openDb(dir);
    try {
      const sessionId = "session-collision";
      const result = await db.importer.importSession(
        makeSession({
          sessionId,
          startedAt: NOW,
          endedAt: ENDED_AT,
          toolUses: [
            { id: "toolu_collide", name: "Read", timestamp: NOW },
            {
              id: "  toolu_collide  ",
              name: "Read",
              timestamp: "2026-07-22T17:00:01.000Z",
            },
          ],
        }),
        "claude"
      );

      assert.equal(result.incomplete, undefined);
      const local = await db.prisma.client.$queryRawUnsafe<{ n: number }[]>(
        "SELECT COUNT(*) AS n FROM agent_component_invocations WHERE session_id = $1",
        sessionId
      );
      assert.equal(Number(local[0]?.n), 2);
      const rows = await readTemplateRows(db, sessionId);
      assert.equal(rows.length, 1);
      assert.equal(rows[0]?.status, OutboxStatus.DeadLettered);
      assert.equal(
        rows[0]?.last_error,
        AgentComponentInvocationSyncLocalError.DuplicateInvocationId
      );
      assert.match(
        JSON.stringify(rows[0]?.payload ?? null),
        DUPLICATE_INVOCATION_ID
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a session with distinct ids records no collision outcome", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aci-no-collision-"));
    const db = await openDb(dir);
    try {
      const sessionId = "session-no-collision";
      const result = await db.importer.importSession(
        makeSession({
          sessionId,
          startedAt: NOW,
          endedAt: ENDED_AT,
          toolUses: [
            { id: "toolu_a", name: "Read", timestamp: NOW },
            {
              id: "toolu_b",
              name: "Read",
              timestamp: "2026-07-22T17:00:01.000Z",
            },
          ],
        }),
        "claude"
      );

      assert.equal(result.incomplete, undefined);
      const rows = await readTemplateRows(db, sessionId);
      assert.ok(rows.length > 0);
      for (const row of rows) {
        assert.equal(row.status, OutboxStatus.Pending);
        assert.equal(row.last_error, null);
      }
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("ISS-4965 the repair redacts definition text an earlier build persisted", () => {
  test("a template holding raw definition text is rebuilt redacted", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aci-canon-redact-"));
    const db = await openDb(dir);
    try {
      const sessionId = "session-canon-redact";
      await importOneToolSession(db, sessionId);
      await persistPaddedLegacyPart(db, sessionId, withRawDefinitionSecret);
      await db.prisma.write((client) =>
        client.$executeRawUnsafe(
          `INSERT INTO agent_component_invocation_sync_cursors
             (source_key, external_session_id, external_generation_id,
              source_sequence, updated_at)
           VALUES ($1, $2, $2, $3, $4)`,
          AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
          INVOCATION_SYNC_CANONICALIZATION_SESSION_ID,
          2,
          NOW
        )
      );

      const result = await repairInvocationSyncCanonicalization(db.prisma);

      assert.deepEqual(result, { inspected: 1, repaired: 1, unrepairable: 0 });
      const [after] = await readTemplateRows(db, sessionId);
      assert.ok(after);
      const serialized = JSON.stringify(after.payload);
      assert.ok(!serialized.includes(SYNTHETIC_GITHUB_TOKEN));
      assert.equal(
        partOf(after.payload).items[0]?.definitionContent,
        "TOKEN=[REDACTED:ghp]"
      );
      assert.equal(cloudAcceptsPartHash(after.payload), true);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

function withRawDefinitionSecret(
  items: AgentComponentInvocationSyncPart["items"]
): AgentComponentInvocationSyncPart["items"] {
  const [first, ...rest] = items;
  if (!first) {
    throw new Error("fixture part must carry an item");
  }
  const definitionContent = `TOKEN=${SYNTHETIC_GITHUB_TOKEN}`;
  return [
    {
      ...first,
      kind: AgentComponentInvocationKind.Skill,
      evidenceClass: AgentComponentInvocationEvidenceClass.TranscriptSnapshot,
      definitionContent,
      ...computeDefinitionHash({
        body: definitionContent,
        kind: AgentComponentInvocationKind.Skill,
      }),
    },
    ...rest,
  ];
}
