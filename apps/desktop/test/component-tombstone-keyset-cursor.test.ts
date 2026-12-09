import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { test } from "vitest";
import { buildAgentComponentSyncSourceKey } from "../src/main/agent-sync/agent-session-sync-source.js";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";
import { projectPacksToComponents } from "../src/main/packs/component-scanner.js";
import { nextComponentOrderingKey } from "../src/main/packs/component-tombstone.js";
import { repairStrandedComponentTombstones } from "../src/main/packs/component-tombstone-repair.js";
import { ComponentScope } from "../src/main/packs/definition-content-collector.js";
import { discoverMcpServers } from "../src/main/packs/mcp-discovery.js";
import {
  createSyncLaneSimulator,
  idsFromCursor,
  readRow,
} from "./component-sync-lane-fixture.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const SCAN_ONE = "2026-01-01T00:00:00.000Z";
const SCAN_TWO = "2026-01-02T00:00:00.000Z";
const SCAN_THREE = "2026-01-03T00:00:00.000Z";

function writeClaudeMcpConfig(
  configPath: string,
  servers: Record<string, unknown>
): void {
  writeFileSync(configPath, JSON.stringify({ mcpServers: servers }), "utf8");
}

test("MCP tombstone behind the sync cursor still re-enters the keyset lane", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "iss6881-mcp-"));
  const configPath = path.join(dir, "claude.json");
  const { prisma, close } = await openTestPrisma();
  try {
    writeClaudeMcpConfig(configPath, { weather: { command: "weather-mcp" } });
    await discoverMcpServers(
      prisma,
      { claudeJsonConfigs: [{ path: configPath, scope: ComponentScope.User }] },
      SCAN_ONE
    );

    const installed = await readRow(prisma, "weather");
    assert.equal(installed.lastSeenAt, SCAN_ONE);
    assert.equal(installed.uninstalledAt, null);

    assert.deepEqual(
      await idsFromCursor(prisma, SCAN_ONE, installed.id),
      [],
      "fixture must place the cursor PAST the row before it is tombstoned"
    );

    writeClaudeMcpConfig(configPath, {});
    const removal = await discoverMcpServers(
      prisma,
      { claudeJsonConfigs: [{ path: configPath, scope: ComponentScope.User }] },
      SCAN_TWO
    );
    assert.equal(removal.tombstoned, 1);

    const tombstoned = await readRow(prisma, "weather");
    assert.equal(tombstoned.uninstalledAt, SCAN_TWO);
    assert.ok(
      tombstoned.lastSeenAt !== null && tombstoned.lastSeenAt > SCAN_TWO,
      `the tombstone must advance the lane's ordering key STRICTLY past the scan instant, not only uninstalled_at; got ${tombstoned.lastSeenAt}`
    );
    assert.ok(
      (await idsFromCursor(prisma, SCAN_ONE, installed.id)).includes(
        installed.id
      ),
      "the uninstall must be emitted incrementally from the drained cursor"
    );

    const repeat = await discoverMcpServers(
      prisma,
      { claudeJsonConfigs: [{ path: configPath, scope: ComponentScope.User }] },
      SCAN_THREE
    );
    assert.equal(repeat.tombstoned, 0);
    const settled = await readRow(prisma, "weather");
    assert.equal(settled.lastSeenAt, tombstoned.lastSeenAt);
    assert.equal(settled.uninstalledAt, SCAN_TWO);
    assert.deepEqual(
      await idsFromCursor(prisma, tombstoned.lastSeenAt ?? "", installed.id),
      [],
      "an already-delivered tombstone must not be emitted twice"
    );
  } finally {
    await close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("MCP tombstone on a legacy NULL last_seen_at row writes a real ordering key", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "iss6881-mcp-null-"));
  const configPath = path.join(dir, "claude.json");
  const { prisma, close } = await openTestPrisma();
  try {
    await prisma.write((client) =>
      client.$executeRawUnsafe(
        `INSERT INTO agent_components
           (id, component_kind, external_id, component_key, name, resolved_state,
            first_seen_at, last_seen_at, uninstalled_at)
         VALUES ($1, $2, 'legacy-server', 'legacy-server', 'legacy-server',
                 'unresolved', $3, NULL, NULL)`,
        "legacy-mcp-id",
        AgentComponentKind.Mcp,
        SCAN_ONE
      )
    );

    const before = await readRow(prisma, "legacy-server");
    assert.equal(
      before.lastSeenAt,
      null,
      "fixture must start with an ABSENT ordering key, not a stamped one"
    );
    assert.deepEqual(
      await idsFromCursor(prisma, SCAN_ONE, ""),
      [],
      "a NULL-keyed row is invisible to any advanced cursor"
    );

    writeClaudeMcpConfig(configPath, {});
    const removal = await discoverMcpServers(
      prisma,
      { claudeJsonConfigs: [{ path: configPath, scope: ComponentScope.User }] },
      SCAN_TWO
    );
    assert.equal(removal.tombstoned, 1);

    const after = await readRow(prisma, "legacy-server");
    assert.equal(after.uninstalledAt, SCAN_TWO);
    assert.ok(
      after.lastSeenAt !== null && after.lastSeenAt > SCAN_TWO,
      `an absent ordering key must be replaced by a key past the scan instant, not left NULL; got ${after.lastSeenAt}`
    );
    assert.deepEqual(await idsFromCursor(prisma, SCAN_ONE, ""), [
      "legacy-mcp-id",
    ]);
  } finally {
    await close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a scan still cannot repair a pre-fix tombstone; the ISS-6906 pass does", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "iss6881-stranded-"));
  const configPath = path.join(dir, "claude.json");
  const { prisma, close } = await openTestPrisma();
  try {
    await prisma.write((client) =>
      client.$executeRawUnsafe(
        `INSERT INTO agent_components
           (id, component_kind, external_id, component_key, name, resolved_state,
            first_seen_at, last_seen_at, uninstalled_at)
         VALUES ($1, $2, 'stranded-server', 'stranded-server', 'stranded-server',
                 'unresolved', $3, $3, $4)`,
        "stranded-mcp-id",
        AgentComponentKind.Mcp,
        SCAN_ONE,
        SCAN_TWO
      )
    );
    assert.deepEqual(
      await idsFromCursor(prisma, SCAN_ONE, "stranded-mcp-id"),
      [],
      "fixture must start behind the cursor"
    );

    writeClaudeMcpConfig(configPath, {});
    const scan = await discoverMcpServers(
      prisma,
      { claudeJsonConfigs: [{ path: configPath, scope: ComponentScope.User }] },
      SCAN_THREE
    );

    assert.equal(scan.tombstoned, 0);
    const unchanged = await readRow(prisma, "stranded-server");
    assert.equal(unchanged.lastSeenAt, SCAN_ONE);
    assert.equal(unchanged.uninstalledAt, SCAN_TWO);
    assert.deepEqual(
      await idsFromCursor(prisma, SCAN_ONE, "stranded-mcp-id"),
      [],
      "a scan does not repair a pre-fix tombstone"
    );

    assert.equal(
      await repairStrandedComponentTombstones(prisma, () => undefined),
      1
    );
    const repaired = await readRow(prisma, "stranded-server");
    assert.equal(
      repaired.uninstalledAt,
      SCAN_TWO,
      "the repair moves the row's lane position, never when it was uninstalled"
    );
    assert.ok(
      repaired.lastSeenAt !== null && repaired.lastSeenAt > SCAN_TWO,
      `the repair must key the row past its own uninstall instant, got ${repaired.lastSeenAt}`
    );
    assert.deepEqual(
      await idsFromCursor(prisma, SCAN_ONE, "stranded-mcp-id"),
      ["stranded-mcp-id"],
      "the stranded uninstall must now be emitted from the drained cursor"
    );
  } finally {
    await close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("pack-projected plugin tombstone re-enters the keyset lane at the CURRENT scan instant", async () => {
  const { prisma, close } = await openTestPrisma();
  const externalId = "claude|/home/u/.claude/packs/demo|demo-pack";
  try {
    await prisma.write((client) =>
      client.agentPack.create({
        data: {
          packId: "demo-pack",
          harness: "claude",
          installPath: "/home/u/.claude/packs/demo",
          detectedAt: SCAN_ONE,
          lastSeenAt: SCAN_ONE,
          uninstalledAt: null,
        },
      })
    );
    await projectPacksToComponents(prisma);

    const installed = await readRow(prisma, externalId);
    assert.equal(installed.lastSeenAt, SCAN_ONE);
    assert.equal(installed.uninstalledAt, null);
    assert.deepEqual(
      await idsFromCursor(prisma, SCAN_ONE, installed.id),
      [],
      "fixture must place the cursor PAST the row before it is tombstoned"
    );

    await prisma.write((client) =>
      client.agentPack.update({
        where: {
          packId_harness_installPath: {
            packId: "demo-pack",
            harness: "claude",
            installPath: "/home/u/.claude/packs/demo",
          },
        },
        data: { uninstalledAt: SCAN_TWO },
      })
    );
    const projection = await projectPacksToComponents(prisma);
    assert.equal(projection.tombstoned, 1);

    const tombstoned = await readRow(prisma, externalId);
    assert.equal(
      tombstoned.uninstalledAt,
      SCAN_TWO,
      "the recorded uninstall instant stays the pack's own, not the scan clock"
    );
    assert.ok(
      tombstoned.lastSeenAt !== null && tombstoned.lastSeenAt > SCAN_TWO,
      `ordering key must advance past the historical uninstall instant, got ${tombstoned.lastSeenAt}`
    );
    assert.ok(
      (await idsFromCursor(prisma, SCAN_ONE, installed.id)).includes(
        installed.id
      ),
      "the uninstall must be emitted incrementally from the drained cursor"
    );
    assert.ok(
      (await idsFromCursor(prisma, SCAN_TWO, installed.id)).includes(
        installed.id
      ),
      "a cursor at the historical uninstall instant must still receive the tombstone"
    );

    const rerun = await projectPacksToComponents(prisma);
    assert.equal(rerun.tombstoned, 1, "the projection still visits the pack");
    assert.deepEqual(
      await idsFromCursor(prisma, tombstoned.lastSeenAt ?? "", installed.id),
      [],
      "an already-delivered tombstone must not be re-emitted by a later scan"
    );
    const settled = await readRow(prisma, externalId);
    assert.equal(settled.lastSeenAt, tombstoned.lastSeenAt);
  } finally {
    await close();
  }
});

function withInterleavedSyncLane(
  prisma: DesktopPrisma,
  lane: { drain: () => Promise<void> }
): DesktopPrisma {
  return {
    client: prisma.client,
    read: (fn) => prisma.read(fn),
    write: async (fn, token, opts) => {
      const result = await prisma.write(fn, token, opts);
      await lane.drain();
      return result;
    },
    readWalProbeHealth: () => prisma.readWalProbeHealth(),
    readStorageExhaustionHealth: () => prisma.readStorageExhaustionHealth(),
    shrinkMemory: () => prisma.shrinkMemory(),
    disconnect: () => prisma.disconnect(),
  };
}

const RACE_PACK_HARNESS = "claude";
const RACE_PACK_INSTALL_PATH = "/home/u/.claude/packs/race";
const RACE_PACK_FIRST = "retired-pack-000";
const RACE_PACK_SECOND = "retired-pack-126";

function racePackExternalId(packId: string): string {
  return `${RACE_PACK_HARNESS}|${RACE_PACK_INSTALL_PATH}|${packId}`;
}

async function createRetiredRacePack(
  prisma: DesktopPrisma,
  packId: string
): Promise<void> {
  await prisma.write((client) =>
    client.agentPack.create({
      data: {
        packId,
        harness: RACE_PACK_HARNESS,
        installPath: RACE_PACK_INSTALL_PATH,
        detectedAt: SCAN_ONE,
        lastSeenAt: SCAN_ONE,
        uninstalledAt: null,
      },
    })
  );
}

async function retireRacePack(
  prisma: DesktopPrisma,
  packId: string
): Promise<void> {
  await prisma.write((client) =>
    client.agentPack.update({
      where: {
        packId_harness_installPath: {
          packId,
          harness: RACE_PACK_HARNESS,
          installPath: RACE_PACK_INSTALL_PATH,
        },
      },
      data: { uninstalledAt: SCAN_TWO },
    })
  );
}

test("a tombstone outranks a cursor the lane advanced to a same-instant sibling row", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await createRetiredRacePack(prisma, RACE_PACK_FIRST);
    await createRetiredRacePack(prisma, RACE_PACK_SECOND);
    await projectPacksToComponents(prisma);

    const first = await readRow(prisma, racePackExternalId(RACE_PACK_FIRST));
    const second = await readRow(prisma, racePackExternalId(RACE_PACK_SECOND));
    assert.ok(
      second.id < first.id,
      `fixture must give the FIRST-visited pack the larger component id, else the same-instant tie is not adversarial; got first=${first.id} second=${second.id}`
    );

    const lane = createSyncLaneSimulator(prisma);
    await lane.drain();
    assert.deepEqual(
      lane.uninstallsDelivered,
      [],
      "nothing is uninstalled yet, so the lane must have delivered no uninstalls"
    );

    await retireRacePack(prisma, RACE_PACK_FIRST);
    await retireRacePack(prisma, RACE_PACK_SECOND);

    const projection = await projectPacksToComponents(
      withInterleavedSyncLane(prisma, lane)
    );
    assert.equal(projection.tombstoned, 2);

    assert.deepEqual(
      [...lane.uninstallsDelivered].sort(),
      [first.id, second.id].sort(),
      "both uninstalls must reach the lane; a tombstone filed at the acknowledged instant with a smaller id is omitted from cloud inventory permanently"
    );
    assert.equal(
      lane.uninstallsDelivered.length,
      2,
      "each uninstall must be delivered exactly once — advancing the ordering key must not re-emit a row the lane already took"
    );

    const firstAfter = await readRow(
      prisma,
      racePackExternalId(RACE_PACK_FIRST)
    );
    const secondAfter = await readRow(
      prisma,
      racePackExternalId(RACE_PACK_SECOND)
    );
    assert.equal(firstAfter.uninstalledAt, SCAN_TWO);
    assert.equal(secondAfter.uninstalledAt, SCAN_TWO);
    assert.ok(
      firstAfter.lastSeenAt !== null &&
        secondAfter.lastSeenAt !== null &&
        secondAfter.lastSeenAt > firstAfter.lastSeenAt,
      `the second tombstone must sort strictly after the first, got first=${firstAfter.lastSeenAt} second=${secondAfter.lastSeenAt}`
    );

    await projectPacksToComponents(prisma);
    await lane.drain();
    assert.equal(
      lane.uninstallsDelivered.length,
      2,
      "a repeat scan must not re-deliver an uninstall the lane already received"
    );
    assert.equal(
      (await readRow(prisma, racePackExternalId(RACE_PACK_SECOND))).lastSeenAt,
      secondAfter.lastSeenAt,
      "an already-tombstoned row must keep its ordering key"
    );
  } finally {
    await close();
  }
});

test("nextComponentOrderingKey clears the highest key already in the table", () => {
  const atInstant = "2026-01-02T00:00:00.000Z";

  assert.ok(
    nextComponentOrderingKey(atInstant, null, null) > atInstant,
    "with no rows to outrank, the key must still clear the scan instant itself"
  );
  assert.ok(
    nextComponentOrderingKey(atInstant, atInstant, null) > atInstant,
    "a table maximum EQUAL to the scan instant is the race: the key must break the tie"
  );

  const ahead = "2026-06-01T00:00:00.000Z";
  assert.ok(
    nextComponentOrderingKey(atInstant, ahead, null) > ahead,
    "a table maximum ahead of the scan clock must still be outranked"
  );

  assert.ok(
    nextComponentOrderingKey(atInstant, "not-a-timestamp", null) > atInstant,
    "an unparseable table maximum must not stop the scan instant from advancing"
  );
});

test("nextComponentOrderingKey clears the durable lane cursor as well", () => {
  const atInstant = "2026-01-02T00:00:00.000Z";
  const cursorAhead = "2026-06-01T00:00:00.000Z";

  assert.ok(
    nextComponentOrderingKey(
      atInstant,
      "2025-01-01T00:00:00.000Z",
      cursorAhead
    ) > cursorAhead,
    "a cursor ahead of BOTH the scan instant and the surviving table maximum must still be outranked"
  );
  assert.ok(
    nextComponentOrderingKey(atInstant, null, atInstant) > atInstant,
    "a cursor EQUAL to the scan instant is the same tie the table maximum poses: the key must break it"
  );

  assert.ok(
    nextComponentOrderingKey(atInstant, cursorAhead, "") > cursorAhead,
    "an empty first-run cursor must not displace the table maximum as the governing floor"
  );
  assert.ok(
    nextComponentOrderingKey(atInstant, null, "not-a-timestamp") > atInstant,
    "an unparseable cursor must not stop the scan instant from advancing"
  );
});

const CURSOR_AHEAD_OF_CLOCK = "2030-01-01T00:00:00.000Z";
const DELETED_CURSOR_ROW_ID = "iss10027-deleted-cursor-row";
const CURSOR_COMPUTE_TARGET = "compute-target-iss10027";

const INSERT_SYNC_STATE_SQL = `INSERT INTO sync_state
     (source_key, observed_top_updated_at, observed_ids_at_top_updated_at, updated_at)
   VALUES ($1, $2, '[]', $3)`;

async function seedDeletedCursorRow(prisma: DesktopPrisma): Promise<void> {
  await prisma.write((client) =>
    client.$executeRawUnsafe(
      `INSERT INTO agent_components
         (id, component_kind, external_id, component_key, name, resolved_state,
          first_seen_at, last_seen_at, uninstalled_at)
       VALUES ($1, $2, $1, $1, $1, 'unresolved', $3, $4, NULL)`,
      DELETED_CURSOR_ROW_ID,
      AgentComponentKind.Mcp,
      SCAN_ONE,
      CURSOR_AHEAD_OF_CLOCK
    )
  );
  await prisma.write((client) =>
    client.$executeRawUnsafe(
      INSERT_SYNC_STATE_SQL,
      buildAgentComponentSyncSourceKey(CURSOR_COMPUTE_TARGET),
      CURSOR_AHEAD_OF_CLOCK,
      SCAN_ONE
    )
  );
  await prisma.write((client) =>
    client.$executeRawUnsafe(
      "DELETE FROM agent_components WHERE id = $1",
      DELETED_CURSOR_ROW_ID
    )
  );
}

test("a tombstone clears a durable cursor whose row was deleted", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "iss10027-mcp-"));
  const configPath = path.join(dir, "claude.json");
  const { prisma, close } = await openTestPrisma();
  try {
    writeClaudeMcpConfig(configPath, { weather: { command: "weather-mcp" } });
    await discoverMcpServers(
      prisma,
      { claudeJsonConfigs: [{ path: configPath, scope: ComponentScope.User }] },
      SCAN_ONE
    );
    const installed = await readRow(prisma, "weather");
    await seedDeletedCursorRow(prisma);

    assert.equal(
      installed.lastSeenAt,
      SCAN_ONE,
      "the surviving table maximum must sit below the durable cursor"
    );
    assert.ok(
      SCAN_TWO < CURSOR_AHEAD_OF_CLOCK,
      "the scan clock must also sit below the cursor, or the table floor alone would clear it"
    );
    assert.deepEqual(
      await idsFromCursor(prisma, CURSOR_AHEAD_OF_CLOCK, DELETED_CURSOR_ROW_ID),
      [],
      "fixture must place the durable cursor PAST every surviving row"
    );

    writeClaudeMcpConfig(configPath, {});
    const removal = await discoverMcpServers(
      prisma,
      { claudeJsonConfigs: [{ path: configPath, scope: ComponentScope.User }] },
      SCAN_TWO
    );
    assert.equal(removal.tombstoned, 1);

    const tombstoned = await readRow(prisma, "weather");
    assert.equal(tombstoned.uninstalledAt, SCAN_TWO);
    assert.ok(
      tombstoned.lastSeenAt !== null &&
        tombstoned.lastSeenAt > CURSOR_AHEAD_OF_CLOCK,
      `the ordering key must clear the DURABLE cursor, not just the surviving table maximum; got ${tombstoned.lastSeenAt}`
    );
    assert.deepEqual(
      await idsFromCursor(prisma, CURSOR_AHEAD_OF_CLOCK, DELETED_CURSOR_ROW_ID),
      [installed.id],
      "the uninstall must re-enter the lane from the durable cursor position"
    );
  } finally {
    await close();
    rmSync(dir, { recursive: true, force: true });
  }
});
