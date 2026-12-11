import { log } from "@repo/observability/log";
import { REVOCATION_RETENTION_MS } from "@repo/realtime-contract/revocations";
import type pg from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MIGRATIONS_DIR, runMigrations } from "../storage/migrate";
import {
  DOC_SYNC_REVOCATION_DROPPED_EVENT,
  pgRevocationLog,
  type RevocationLog,
} from "../storage/revocation-log";
import { ORG, OTHER_ORG } from "../test-support/test-tokens";
import { integrationPg } from "./integration/integration-env";
import { createTestSchema, type TestSchema } from "./integration/test-schema";

const NOW = 5_000_000_000;
const USER_A = "user-a";
const USER_B = "user-b";

async function rows(pool: pg.Pool): Promise<unknown[]> {
  const result = await pool.query(
    "SELECT target, at_ms::text AS at_ms FROM revocation ORDER BY at_ms, target::text"
  );
  return result.rows;
}

describe.skipIf(!integrationPg)("the revocation log in Postgres", () => {
  let schema: TestSchema;
  let pool: pg.Pool;
  let revocationLog: RevocationLog;

  beforeEach(async () => {
    if (!integrationPg) {
      return;
    }
    schema = await createTestSchema(integrationPg);
    pool = schema.connect();
    await runMigrations(pool, MIGRATIONS_DIR);
    revocationLog = pgRevocationLog(pool);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await schema?.drop();
  });

  it("reads back the revokes inside the retention window and trims older ones on append", async () => {
    const expired = {
      target: { userId: USER_A },
      at: NOW - REVOCATION_RETENTION_MS - 1,
    };
    const live = { target: { orgId: ORG }, at: NOW };

    await revocationLog.append(expired);
    await revocationLog.append(live);

    expect(await revocationLog.read(NOW)).toEqual([live]);
    expect(await rows(pool)).toEqual([
      { target: { orgId: ORG }, at_ms: String(NOW) },
    ]);
  });

  it("leaves out a revoke older than the window it is read in", async () => {
    const revocation = { target: { userId: USER_A }, at: NOW };
    await revocationLog.append(revocation);

    expect(await revocationLog.read(NOW + REVOCATION_RETENTION_MS)).toEqual([
      revocation,
    ]);
    expect(await revocationLog.read(NOW + REVOCATION_RETENTION_MS + 1)).toEqual(
      []
    );
  });

  it("keeps one row per target at its latest time, and every target apart", async () => {
    await revocationLog.append({ target: { userId: USER_A }, at: NOW });
    await revocationLog.append({ target: { userId: USER_A }, at: NOW - 10 });
    await revocationLog.append({ target: { userId: USER_B }, at: NOW - 20 });
    await revocationLog.append({ target: { orgId: ORG }, at: NOW - 30 });
    await revocationLog.append({ target: { orgId: OTHER_ORG }, at: NOW + 40 });

    const read = await revocationLog.read(NOW);

    expect(read).toHaveLength(4);
    expect(read).toEqual(
      expect.arrayContaining([
        { target: { userId: USER_A }, at: NOW },
        { target: { userId: USER_B }, at: NOW - 20 },
        { target: { orgId: ORG }, at: NOW - 30 },
        { target: { orgId: OTHER_ORG }, at: NOW + 40 },
      ])
    );
  });

  it("drops a malformed row with a warning that carries its size, never its content", async () => {
    const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);
    const secret = "do-not-log-this";
    const live = { target: { userId: USER_A }, at: NOW };
    await pool.query(
      "INSERT INTO revocation (target, at_ms) VALUES ($1::jsonb, $2), ($3::jsonb, $4)",
      [JSON.stringify({ secret }), NOW, JSON.stringify({ userId: "" }), NOW]
    );
    await revocationLog.append(live);

    expect(await revocationLog.read(NOW)).toEqual([live]);
    expect(warn.mock.calls.map(([, fields]) => fields)).toEqual([
      { event: DOC_SYNC_REVOCATION_DROPPED_EVENT, bytes: expect.any(Number) },
      { event: DOC_SYNC_REVOCATION_DROPPED_EVENT, bytes: expect.any(Number) },
    ]);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(secret);
  });
});
