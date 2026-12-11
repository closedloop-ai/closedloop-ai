import assert from "node:assert/strict";
import { afterAll, test } from "vitest";
import {
  queryComponentModelTrend,
  queryIsSkillLoaded,
  querySubagentFrequency,
} from "../src/main/dashboard/optimization-analytics-queries.js";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const originalTz = process.env.TZ;
process.env.TZ = "America/Chicago";
afterAll(() => {
  if (originalTz === undefined) {
    Reflect.deleteProperty(process.env, "TZ");
  } else {
    process.env.TZ = originalTz;
  }
});

const openStores: Array<() => Promise<void>> = [];
afterAll(async () => {
  for (const close of openStores) {
    await close();
  }
});

async function openScopedPrisma(): Promise<DesktopPrisma> {
  const { prisma, close } = await openTestPrisma();
  openStores.push(close);
  return prisma;
}

const TREND_DAYS = 30;
const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);
const NOW = new Date();
const RECENT_TS = new Date(
  Date.UTC(NOW.getUTCFullYear(), NOW.getUTCMonth(), NOW.getUTCDate(), 12, 0, 0)
).toISOString();
const RECENT_DAY = RECENT_TS.slice(0, 10);

async function insertSession(
  prisma: DesktopPrisma,
  id: string,
  startedAt: string
): Promise<void> {
  await prisma.write((client) =>
    client.$executeRawUnsafe(
      `INSERT INTO sessions (id, name, status, started_at, updated_at, harness)
       VALUES ($1, $1, 'completed', $2, $2, 'claude')`,
      id,
      startedAt
    )
  );
}

async function insertAgentComponent(
  prisma: DesktopPrisma,
  id: string,
  componentKind: string,
  componentKey: string
): Promise<void> {
  await prisma.write((client) =>
    client.$executeRawUnsafe(
      `INSERT INTO agent_components
         (id, component_kind, external_id, component_key, first_seen_at, last_seen_at)
       VALUES ($1, $2, $1, $3, '2026-01-01T00:00:00.000Z', '2026-06-01T00:00:00.000Z')`,
      id,
      componentKind,
      componentKey
    )
  );
}

async function insertUsageWithHash(
  prisma: DesktopPrisma,
  sessionId: string,
  componentKind: string,
  componentKey: string,
  invocations: number,
  versionHash: string,
  lastInvokedAt: string
): Promise<void> {
  await prisma.write((client) =>
    client.$executeRawUnsafe(
      `INSERT INTO agent_component_session_usage
         (session_id, component_kind, component_key, invocations, error_count,
          started_day, component_version_hash, last_invoked_at)
       VALUES ($1, $2, $3, $4, 0, $5, $6, $7)`,
      sessionId,
      componentKind,
      componentKey,
      invocations,
      RECENT_DAY,
      versionHash,
      lastInvokedAt
    )
  );
}

async function insertTokenEvent(
  prisma: DesktopPrisma,
  sessionId: string,
  model: string,
  inputTokens: number,
  createdAt: string
): Promise<void> {
  await prisma.write((client) =>
    client.$executeRawUnsafe(
      `INSERT INTO token_events
         (session_id, model, created_at, input_tokens, output_tokens,
          cache_read_tokens, cache_write_tokens, cost_usd_estimated)
       VALUES ($1, $2, $3, $4, 0, 0, 0, 0)`,
      sessionId,
      model,
      createdAt,
      inputTokens
    )
  );
}

async function seedVersionSession(
  prisma: DesktopPrisma,
  opts: {
    sessionId: string;
    kind: string;
    key: string;
    versionHash: string;
    invocations: number;
    inputTokens: number;
  }
): Promise<void> {
  await insertSession(prisma, opts.sessionId, RECENT_TS);
  await insertUsageWithHash(
    prisma,
    opts.sessionId,
    opts.kind,
    opts.key,
    opts.invocations,
    opts.versionHash,
    RECENT_TS
  );
  await insertTokenEvent(
    prisma,
    opts.sessionId,
    "claude-opus-4-5",
    opts.inputTokens,
    RECENT_TS
  );
}

test("getComponentModelTrend: fingerprint scopes token sums to one content version; no fingerprint sums both", async () => {
  const prisma = await openScopedPrisma();
  const kind = "command";
  const key = "deploy";
  await seedVersionSession(prisma, {
    sessionId: "s-cmd-a",
    kind,
    key,
    versionHash: HASH_A,
    invocations: 1,
    inputTokens: 100,
  });
  await seedVersionSession(prisma, {
    sessionId: "s-cmd-b",
    kind,
    key,
    versionHash: HASH_B,
    invocations: 1,
    inputTokens: 900,
  });

  const scopedA = await queryComponentModelTrend(
    prisma,
    kind,
    key,
    null,
    TREND_DAYS,
    HASH_A
  );
  const scopedB = await queryComponentModelTrend(
    prisma,
    kind,
    key,
    null,
    TREND_DAYS,
    HASH_B
  );
  const nameLevel = await queryComponentModelTrend(
    prisma,
    kind,
    key,
    null,
    TREND_DAYS
  );

  const inputTokensOf = (r: { points: { inputTokens: number }[] }) =>
    r.points.reduce((sum, p) => sum + p.inputTokens, 0);

  assert.equal(inputTokensOf(scopedA), 100);
  assert.equal(inputTokensOf(scopedB), 900);
  assert.notEqual(inputTokensOf(scopedA), inputTokensOf(scopedB));
  assert.equal(inputTokensOf(nameLevel), 1000);
});

test("getSubagentFrequency: fingerprint scopes invocations to one content version; no fingerprint sums both", async () => {
  const prisma = await openScopedPrisma();
  const kind = "subagent";
  const key = "reviewer";
  await seedVersionSession(prisma, {
    sessionId: "s-sub-a",
    kind,
    key,
    versionHash: HASH_A,
    invocations: 2,
    inputTokens: 10,
  });
  await seedVersionSession(prisma, {
    sessionId: "s-sub-b",
    kind,
    key,
    versionHash: HASH_B,
    invocations: 5,
    inputTokens: 10,
  });

  const scopedA = await querySubagentFrequency(prisma, key, TREND_DAYS, HASH_A);
  const scopedB = await querySubagentFrequency(prisma, key, TREND_DAYS, HASH_B);
  const nameLevel = await querySubagentFrequency(prisma, key, TREND_DAYS);

  const invocationsOf = (r: { points: { invocations: number }[] }) =>
    r.points.reduce((sum, p) => sum + p.invocations, 0);
  const sessionsOf = (r: { points: { sessionCount: number }[] }) =>
    r.points.reduce((sum, p) => sum + p.sessionCount, 0);

  assert.equal(invocationsOf(scopedA), 2);
  assert.equal(sessionsOf(scopedA), 1);
  assert.equal(invocationsOf(scopedB), 5);
  assert.equal(sessionsOf(scopedB), 1);
  assert.notEqual(invocationsOf(scopedA), invocationsOf(scopedB));
  assert.equal(invocationsOf(nameLevel), 7);
  assert.equal(sessionsOf(nameLevel), 2);
});

test("isSkillLoaded: fingerprint scopes total invocations to one content version; no fingerprint sums both", async () => {
  const prisma = await openScopedPrisma();
  const kind = "skill";
  const key = "lint";
  await insertAgentComponent(prisma, "ac-skill-lint", kind, key);
  await seedVersionSession(prisma, {
    sessionId: "s-skill-a",
    kind,
    key,
    versionHash: HASH_A,
    invocations: 3,
    inputTokens: 10,
  });
  await seedVersionSession(prisma, {
    sessionId: "s-skill-b",
    kind,
    key,
    versionHash: HASH_B,
    invocations: 4,
    inputTokens: 10,
  });

  const scopedA = await queryIsSkillLoaded(prisma, key, HASH_A);
  const scopedB = await queryIsSkillLoaded(prisma, key, HASH_B);
  const nameLevel = await queryIsSkillLoaded(prisma, key);

  assert.equal(scopedA.existsInInventory, true);
  assert.equal(scopedB.existsInInventory, true);
  assert.equal(scopedA.hasUsage, true);
  assert.equal(scopedB.hasUsage, true);
  assert.equal(scopedA.totalInvocations, 3);
  assert.equal(scopedB.totalInvocations, 4);
  assert.notEqual(scopedA.totalInvocations, scopedB.totalInvocations);
  assert.equal(nameLevel.totalInvocations, 7);
});

test("isSkillLoaded: fingerprint matching no usage row reports zero, not the other version", async () => {
  const prisma = await openScopedPrisma();
  const kind = "skill";
  const key = "format";
  await insertAgentComponent(prisma, "ac-skill-format", kind, key);
  await seedVersionSession(prisma, {
    sessionId: "s-format-a",
    kind,
    key,
    versionHash: HASH_A,
    invocations: 6,
    inputTokens: 10,
  });

  const missing = await queryIsSkillLoaded(prisma, key, HASH_B);
  assert.equal(missing.existsInInventory, true);
  assert.equal(missing.hasUsage, false);
  assert.equal(missing.totalInvocations, 0);
  assert.equal(missing.lastUsedAt, null);
});
