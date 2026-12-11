import assert from "node:assert/strict";
import { test } from "vitest";
import { readStoredInvocationRows } from "../src/main/database/component-invocation-sync-item.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const SESSION_ID = "iss10720-stored-projection";
const STAMP = "2026-09-26T00:00:00.000Z";

const FOOTPRINT_TOKENS = 910n;
const FINDINGS_EMITTED = 920n;
const FINDINGS_INVALIDATED = 930n;

test("the stored projection returns every column under its own name", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await prisma.write((tx) =>
      tx.$executeRawUnsafe(
        `INSERT INTO sessions (id, name, status, started_at, updated_at, harness, cwd)
         VALUES ($1, $1, 'inactive', $2, $2, 'claude', '/repo')`,
        SESSION_ID,
        STAMP
      )
    );
    await prisma.write((tx) =>
      tx.$executeRawUnsafe(
        `INSERT INTO agent_component_invocations
           (id, session_id, external_invocation_id, component_kind, component_key,
            relationship, invoked_at, sequence, anchor_kind, anchor_value,
            attribution_status, evidence_class, footprint_tokens,
            usage_measurement, lines_added, lines_removed, succeeded,
            findings_emitted, findings_invalidated, attribution_source,
            created_at, updated_at)
         VALUES ($1, $2, $1, 'subagent', 'reviewer', 'direct', $3, 0, 'session',
                 $2, 'exact', 'transcript', $4, 'measured', 7, 3, 1, $5, $6,
                 'harnessOtel', $3, $3)`,
        `${SESSION_ID}-inv-0`,
        SESSION_ID,
        STAMP,
        FOOTPRINT_TOKENS,
        FINDINGS_EMITTED,
        FINDINGS_INVALIDATED
      )
    );

    const rows = await prisma.read((tx) =>
      readStoredInvocationRows(tx, SESSION_ID)
    );

    assert.equal(rows.length, 1);
    const row = rows[0];
    assert.equal(BigInt(row.findings_invalidated ?? -1n), FINDINGS_INVALIDATED);
    assert.equal(BigInt(row.footprint_tokens ?? -1n), FOOTPRINT_TOKENS);
    assert.equal(BigInt(row.findings_emitted ?? -1n), FINDINGS_EMITTED);
    assert.equal(row.usage_measurement, "measured");
    assert.equal(Number(row.lines_added), 7);
    assert.equal(Number(row.lines_removed), 3);
    assert.equal(row.attribution_source, "harnessOtel");
  } finally {
    await close();
  }
});
