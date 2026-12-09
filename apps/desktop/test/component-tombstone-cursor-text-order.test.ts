import assert from "node:assert/strict";
import { test } from "vitest";
import { buildAgentComponentSyncSourceKey } from "../src/main/agent-sync/agent-session-sync-source.js";
import { componentCursorRank } from "../src/main/database/component-cursor-rank.js";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";
import { gatewayLog } from "../src/main/logging/gateway-logger.js";
import { reserveComponentOrderingKey } from "../src/main/packs/component-tombstone.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const WHOLE_SECOND_CURSOR = "2030-01-01T00:00:00Z";

const UNREADABLE_CURSOR = "2030-01-01 00:00:00";

const END_OF_RANGE_CURSOR = "9999-12-31T23:59:59.999Z";
const CURSOR_COMPUTE_TARGET = "compute-target-iss10027-text-order";
const SCAN_INSTANT = "2026-01-01T00:00:00.000Z";

const INSERT_SYNC_STATE_SQL = `INSERT INTO sync_state
     (source_key, observed_top_updated_at, observed_ids_at_top_updated_at, updated_at)
   VALUES ($1, $2, '[]', $3)`;

async function withCapturedWarnings<T>(
  run: () => Promise<T>
): Promise<{ result: T; warnings: string[] }> {
  const warnings: string[] = [];
  const original = gatewayLog.warn.bind(gatewayLog);
  gatewayLog.warn = (tag: string, message: string) => {
    warnings.push(`${tag}: ${message}`);
  };
  try {
    return { result: await run(), warnings };
  } finally {
    gatewayLog.warn = original;
  }
}

async function seedLaneCursor(
  prisma: DesktopPrisma,
  position: string
): Promise<void> {
  await prisma.write((client) =>
    client.$executeRawUnsafe(
      INSERT_SYNC_STATE_SQL,
      buildAgentComponentSyncSourceKey(CURSOR_COMPUTE_TARGET),
      position,
      SCAN_INSTANT
    )
  );
}

test("ISS-11327: a whole-second durable cursor is now CLEARED, because the lane ranks", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await seedLaneCursor(prisma, WHOLE_SECOND_CURSOR);

    const { result: key, warnings } = await withCapturedWarnings(() =>
      prisma.write((client) =>
        reserveComponentOrderingKey(client, SCAN_INSTANT)
      )
    );

    assert.equal(
      key,
      "2030-01-01T00:00:00.001Z",
      "the durable cursor's instant must floor the key even when stored non-canonically"
    );

    assert.ok(
      key < WHOLE_SECOND_CURSOR,
      "fixture must keep the minted key below the RAW cursor in byte order"
    );

    assert.ok(
      key > componentCursorRank(WHOLE_SECOND_CURSOR),
      "the minted key must clear the floor in the order the lane now uses"
    );
    assert.deepEqual(
      warnings,
      [],
      `a floor the lane will sort behind must not warn; got ${JSON.stringify(warnings)}`
    );
  } finally {
    await close();
  }
});

test("ISS-11327: a durable cursor with no readable instant is reported as corrupt", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await seedLaneCursor(prisma, UNREADABLE_CURSOR);

    const { result: key, warnings } = await withCapturedWarnings(() =>
      prisma.write((client) =>
        reserveComponentOrderingKey(client, SCAN_INSTANT)
      )
    );

    assert.equal(key, "2026-01-01T00:00:00.001Z");
    assert.ok(
      warnings.some(
        (line) =>
          line.includes("no readable instant") &&
          line.includes(UNREADABLE_CURSOR)
      ),
      `an unrankable cursor must be reported with the RAW stored value; got ${JSON.stringify(warnings)}`
    );
  } finally {
    await close();
  }
});

test("ISS-11327: a floor the minted key genuinely cannot clear is still reported", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await seedLaneCursor(prisma, END_OF_RANGE_CURSOR);

    const { result: key, warnings } = await withCapturedWarnings(() =>
      prisma.write((client) =>
        reserveComponentOrderingKey(client, SCAN_INSTANT)
      )
    );

    assert.equal(key, "+010000-01-01T00:00:00.000Z");
    assert.ok(
      key < componentCursorRank(END_OF_RANGE_CURSOR),
      "fixture must keep the minted key below the RANKED floor, or nothing here is being tested"
    );
    assert.ok(
      warnings.some(
        (line) =>
          line.includes("does not sort above") &&
          line.includes("durable lane cursor")
      ),
      `the uncleared floor must be reported; got ${JSON.stringify(warnings)}`
    );
  } finally {
    await close();
  }
});

test("a canonical durable cursor the key clears is not reported", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    const canonicalCursor = "2030-01-01T00:00:00.000Z";
    await seedLaneCursor(prisma, canonicalCursor);

    const { result: key, warnings } = await withCapturedWarnings(() =>
      prisma.write((client) =>
        reserveComponentOrderingKey(client, SCAN_INSTANT)
      )
    );

    assert.equal(key, "2030-01-01T00:00:00.001Z");
    assert.ok(
      key > canonicalCursor,
      "a canonical cursor must be cleared in TEXT order"
    );
    assert.deepEqual(
      warnings,
      [],
      `a cleared floor must not warn; got ${JSON.stringify(warnings)}`
    );
  } finally {
    await close();
  }
});
