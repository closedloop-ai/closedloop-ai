import assert from "node:assert/strict";
import { afterAll, test } from "vitest";
import { rebuildAgentComponentSessionUsageFromInvocations } from "../src/main/database/component-session-usage-rollup.js";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const OFFSET_FORM_LATEST = "2026-06-22T09:00:00-05:30";
const WHOLE_SECOND_EARLIEST = "2026-06-22T10:00:00Z";
const SUBSECOND_MIDDLE = "2026-06-22T10:00:00.500Z";
const UNPARSEABLE_OFFSET = "2026-06-22T21:00:00.000+0530";

const SEED_ROW_STAMP = "2026-06-22T00:00:00.000Z";

const SEED_SESSION_STARTED_AT = "2026-06-22T00:00:00.000Z";
const CANONICAL_EARLIEST = "2026-06-22T10:00:00.000Z";
const CANONICAL_LATEST = "2026-06-22T14:30:00.000Z";

const openStores: Array<() => Promise<void>> = [];
afterAll(async () => {
  await Promise.allSettled(openStores.map((close) => close()));
});

async function openStore(): Promise<DesktopPrisma> {
  const { prisma, close } = await openTestPrisma();
  openStores.push(close);
  return prisma;
}

async function seedSession(
  prisma: DesktopPrisma,
  sessionId: string,
  startedAt: string = SEED_SESSION_STARTED_AT
): Promise<void> {
  await prisma.write((client) =>
    client.$executeRawUnsafe(
      `INSERT INTO sessions (id, name, status, started_at, updated_at, harness, cwd)
       VALUES ($1, $1, 'inactive', $2, '2026-06-22T00:00:00.000Z', 'claude', '/repo')`,
      sessionId,
      startedAt
    )
  );
}

async function rolledUpStartedDay(
  prisma: DesktopPrisma,
  sessionId: string
): Promise<string | null> {
  await prisma.write((client) =>
    client.$transaction((tx) =>
      rebuildAgentComponentSessionUsageFromInvocations(tx, [sessionId])
    )
  );
  const rows = await prisma.read((client) =>
    client.$queryRawUnsafe<{ started_day: string | null }[]>(
      "SELECT started_day FROM agent_component_session_usage WHERE session_id = $1",
      sessionId
    )
  );
  if (rows.length !== 1) {
    throw new Error(`expected exactly one usage row, got ${rows.length}`);
  }
  return rows[0].started_day;
}

async function seedInvocations(
  prisma: DesktopPrisma,
  sessionId: string,
  invokedAts: readonly (string | null)[],
  componentKey = "Read"
): Promise<void> {
  for (const [index, invokedAt] of invokedAts.entries()) {
    await prisma.write((client) =>
      client.$executeRawUnsafe(
        `INSERT INTO agent_component_invocations
           (id, session_id, external_invocation_id, component_kind, component_key,
            relationship, invoked_at, sequence, anchor_kind, anchor_value,
            attribution_status, evidence_class, created_at, updated_at)
         VALUES ($1, $2, $1, 'tool', $6, 'direct', $3, $4, 'timestamp', $1,
                 'exact', 'transcript', $5, $5)`,
        `${sessionId}-${componentKey}-inv-${index}`,
        sessionId,
        invokedAt,
        index,
        SEED_ROW_STAMP,
        componentKey
      )
    );
  }
}

async function rollupBounds(
  prisma: DesktopPrisma,
  sessionId: string,
  componentKey = "Read"
): Promise<{
  first_invoked_at: string | null;
  last_invoked_at: string | null;
}> {
  await prisma.write((client) =>
    client.$transaction((tx) =>
      rebuildAgentComponentSessionUsageFromInvocations(tx, [sessionId])
    )
  );
  const rows = await prisma.read((client) =>
    client.$queryRawUnsafe<
      { first_invoked_at: string | null; last_invoked_at: string | null }[]
    >(
      `SELECT first_invoked_at, last_invoked_at
         FROM agent_component_session_usage
        WHERE session_id = $1 AND component_key = $2`,
      sessionId,
      componentKey
    )
  );
  const row = rows[0];
  if (!row || rows.length !== 1) {
    throw new Error(
      `expected exactly one rolled-up usage row, got ${rows.length}`
    );
  }
  return row;
}

test("persists the latest instant, not the largest byte string, as last_invoked_at", async () => {
  const prisma = await openStore();
  await seedSession(prisma, "s-canonical");
  await seedInvocations(prisma, "s-canonical", [
    OFFSET_FORM_LATEST,
    WHOLE_SECOND_EARLIEST,
    SUBSECOND_MIDDLE,
  ]);
  const bounds = await rollupBounds(prisma, "s-canonical");
  assert.equal(bounds.last_invoked_at, CANONICAL_LATEST);
});

test("persists the earliest instant, not the smallest byte string, as first_invoked_at", async () => {
  const prisma = await openStore();
  await seedSession(prisma, "s-first");
  await seedInvocations(prisma, "s-first", [
    OFFSET_FORM_LATEST,
    WHOLE_SECOND_EARLIEST,
    SUBSECOND_MIDDLE,
  ]);
  const bounds = await rollupBounds(prisma, "s-first");
  assert.equal(bounds.first_invoked_at, CANONICAL_EARLIEST);
});

test("one un-canonicalizable invocation drops both bounds to the raw column verbatim", async () => {
  const prisma = await openStore();
  await seedSession(prisma, "s-legacy");
  await seedInvocations(prisma, "s-legacy", [
    OFFSET_FORM_LATEST,
    WHOLE_SECOND_EARLIEST,
    SUBSECOND_MIDDLE,
    UNPARSEABLE_OFFSET,
  ]);
  const bounds = await rollupBounds(prisma, "s-legacy");
  assert.equal(bounds.first_invoked_at, OFFSET_FORM_LATEST);
  assert.equal(bounds.last_invoked_at, UNPARSEABLE_OFFSET);
});

test("a NULL invoked_at does not drop its group out of canonical mode", async () => {
  const prisma = await openStore();
  await seedSession(prisma, "s-null");
  await seedInvocations(prisma, "s-null", [
    null,
    WHOLE_SECOND_EARLIEST,
    SUBSECOND_MIDDLE,
  ]);
  const bounds = await rollupBounds(prisma, "s-null");
  assert.equal(bounds.last_invoked_at, SUBSECOND_MIDDLE);
});

test("an un-canonicalizable row drops only its OWN group, not its session", async () => {
  const prisma = await openStore();
  await seedSession(prisma, "s-groups");
  await seedInvocations(
    prisma,
    "s-groups",
    [OFFSET_FORM_LATEST, WHOLE_SECOND_EARLIEST, UNPARSEABLE_OFFSET],
    "Bash"
  );
  await seedInvocations(
    prisma,
    "s-groups",
    [OFFSET_FORM_LATEST, WHOLE_SECOND_EARLIEST, SUBSECOND_MIDDLE],
    "Read"
  );
  const dissenting = await rollupBounds(prisma, "s-groups", "Bash");
  assert.equal(dissenting.last_invoked_at, UNPARSEABLE_OFFSET);
  const clean = await rollupBounds(prisma, "s-groups", "Read");
  assert.equal(clean.last_invoked_at, CANONICAL_LATEST);
});

test("ISS-7579: started_day is the UTC day prefix of a date-shaped started_at", async () => {
  const prisma = await openStore();
  await seedSession(prisma, "s-day-shaped", "2026-03-09T23:45:00.000Z");
  await seedInvocations(prisma, "s-day-shaped", [CANONICAL_EARLIEST]);
  assert.equal(await rolledUpStartedDay(prisma, "s-day-shaped"), "2026-03-09");
});

test("ISS-7579: started_day is NULL for a started_at with no leading date", async () => {
  const prisma = await openStore();
  await seedSession(prisma, "s-day-unshaped", "not-a-timestamp");
  await seedInvocations(prisma, "s-day-unshaped", [CANONICAL_EARLIEST]);
  assert.equal(await rolledUpStartedDay(prisma, "s-day-unshaped"), null);
});
