import assert from "node:assert/strict";
import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { test } from "vitest";
import { buildAgentComponentSyncSourceKey } from "../src/main/agent-sync/agent-session-sync-source.js";
import { startBootMaintenance } from "../src/main/database/boot-maintenance.js";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";
import { applyComponentTombstone } from "../src/main/packs/component-tombstone.js";
import {
  type ComponentTombstoneRepairDb,
  repairStrandedComponentTombstones,
} from "../src/main/packs/component-tombstone-repair.js";
import {
  createSyncLaneSimulator,
  idsFromCursor,
  readRow,
} from "./component-sync-lane-fixture.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const INSTALLED_AT = "2026-01-01T00:00:00.000Z";
const UNINSTALLED_AT = "2026-01-02T00:00:00.000Z";
const LATER_SCAN = "2026-01-03T00:00:00.000Z";

const INSERT_COMPONENT_SQL = `INSERT INTO agent_components
     (id, component_kind, external_id, component_key, name, resolved_state,
      first_seen_at, last_seen_at, uninstalled_at)
   VALUES ($1, $2, $3, $3, $3, 'unresolved', $4, $5, $6)`;

async function seedComponent(
  prisma: DesktopPrisma,
  input: {
    id: string;
    externalId: string;
    lastSeenAt: string | null;
    uninstalledAt: string | null;
  }
): Promise<void> {
  await prisma.write((client) =>
    client.$executeRawUnsafe(
      INSERT_COMPONENT_SQL,
      input.id,
      AgentComponentKind.Mcp,
      input.externalId,
      INSTALLED_AT,
      input.lastSeenAt,
      input.uninstalledAt
    )
  );
}

async function tombstoneWithoutAdvancingKey(
  prisma: DesktopPrisma,
  id: string
): Promise<void> {
  await prisma.write((client) =>
    client.$executeRawUnsafe(
      "UPDATE agent_components SET uninstalled_at = $1 WHERE id = $2",
      UNINSTALLED_AT,
      id
    )
  );
}

async function tombstoneAtTheSameInstant(
  prisma: DesktopPrisma,
  id: string
): Promise<void> {
  await prisma.write((client) =>
    client.$executeRawUnsafe(
      `UPDATE agent_components
          SET uninstalled_at = $1,
              last_seen_at = $1
        WHERE id = $2`,
      UNINSTALLED_AT,
      id
    )
  );
}

test("a pre-fix tombstone re-enters the lane exactly once, and the repair is idempotent", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await seedComponent(prisma, {
      id: "stranded-a",
      externalId: "stranded-a",
      lastSeenAt: INSTALLED_AT,
      uninstalledAt: null,
    });
    await seedComponent(prisma, {
      id: "stranded-b",
      externalId: "stranded-b",
      lastSeenAt: INSTALLED_AT,
      uninstalledAt: null,
    });

    const lane = createSyncLaneSimulator(prisma);
    await lane.drain();
    assert.deepEqual(
      lane.uninstallsDelivered,
      [],
      "nothing is uninstalled yet, so the lane must have delivered no uninstalls"
    );

    await tombstoneWithoutAdvancingKey(prisma, "stranded-a");
    await tombstoneWithoutAdvancingKey(prisma, "stranded-b");
    await lane.drain();
    assert.deepEqual(
      lane.uninstallsDelivered,
      [],
      "fixture must be genuinely stranded — the lane must not already have these uninstalls"
    );

    assert.equal(
      await repairStrandedComponentTombstones(prisma, () => undefined),
      2,
      "the repair must re-enter both stranded uninstalls"
    );
    await lane.drain();
    assert.deepEqual(
      [...lane.uninstallsDelivered].sort(),
      ["stranded-a", "stranded-b"],
      "both stranded uninstalls must now reach the lane"
    );

    const afterFirst = await readRow(prisma, "stranded-a");
    assert.equal(
      await repairStrandedComponentTombstones(prisma, () => undefined),
      0,
      "a second run must select nothing — a repaired row no longer matches the predicate"
    );
    assert.equal(
      (await readRow(prisma, "stranded-a")).lastSeenAt,
      afterFirst.lastSeenAt,
      "a second run must not churn an already-repaired row's ordering key"
    );
    await lane.drain();
    assert.equal(
      lane.uninstallsDelivered.length,
      2,
      "each stranded uninstall must be delivered EXACTLY once across every drain"
    );
  } finally {
    await close();
  }
});

test("a tombstone the lane already received correctly is never re-emitted", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await seedComponent(prisma, {
      id: "delivered-1",
      externalId: "delivered-1",
      lastSeenAt: INSTALLED_AT,
      uninstalledAt: null,
    });
    const lane = createSyncLaneSimulator(prisma);
    await lane.drain();

    assert.equal(
      await applyComponentTombstone(prisma, {
        uninstalledAt: UNINSTALLED_AT,
        scanInstant: LATER_SCAN,
        whereSql: "id = $3 AND uninstalled_at IS NULL",
        whereParams: ["delivered-1"],
      }),
      1
    );
    await lane.drain();
    assert.deepEqual(
      lane.uninstallsDelivered,
      ["delivered-1"],
      "precondition: the post-fix tombstone reaches the lane on its own"
    );
    const delivered = await readRow(prisma, "delivered-1");

    assert.equal(
      await repairStrandedComponentTombstones(prisma, () => undefined),
      0,
      "the repair must not select a tombstone whose ordering key already cleared its uninstall instant"
    );
    assert.equal(
      (await readRow(prisma, "delivered-1")).lastSeenAt,
      delivered.lastSeenAt,
      "an already-delivered tombstone must keep its ordering key"
    );
    await lane.drain();
    assert.equal(
      lane.uninstallsDelivered.length,
      1,
      "an already-delivered uninstall must not be sent to the cloud a second time"
    );
  } finally {
    await close();
  }
});

test("the repair keys a row at its OWN scan instant, not the row's historical one", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await seedComponent(prisma, {
      id: "historical-1",
      externalId: "historical-1",
      lastSeenAt: INSTALLED_AT,
      uninstalledAt: UNINSTALLED_AT,
    });

    const beforeRepair = new Date().toISOString();
    assert.equal(
      await repairStrandedComponentTombstones(prisma, () => undefined),
      1
    );

    const repaired = await readRow(prisma, "historical-1");
    assert.ok(
      repaired.lastSeenAt !== null && repaired.lastSeenAt > beforeRepair,
      `the ordering key must come from the repair's own scan instant; got ${repaired.lastSeenAt}`
    );
    assert.equal(
      repaired.uninstalledAt,
      UNINSTALLED_AT,
      "the repair must not rewrite WHEN the component stopped being installed"
    );
  } finally {
    await close();
  }
});

test("a legacy NULL ordering key is repaired, and an installed row is left alone", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await seedComponent(prisma, {
      id: "legacy-null",
      externalId: "legacy-null",
      lastSeenAt: null,
      uninstalledAt: UNINSTALLED_AT,
    });
    await seedComponent(prisma, {
      id: "live-null",
      externalId: "live-null",
      lastSeenAt: null,
      uninstalledAt: null,
    });

    assert.deepEqual(
      await idsFromCursor(prisma, LATER_SCAN, "zzz"),
      [],
      "precondition: the cursor is drained past both rows"
    );

    assert.equal(
      await repairStrandedComponentTombstones(prisma, () => undefined),
      1,
      "exactly the NULL-keyed tombstone is repaired; the installed row is not"
    );
    assert.deepEqual(
      await idsFromCursor(prisma, LATER_SCAN, "zzz"),
      ["legacy-null"],
      "the NULL-keyed uninstall must re-enter the lane, and nothing else may"
    );
    assert.equal(
      (await readRow(prisma, "live-null")).lastSeenAt,
      null,
      "an installed row's ordering key must not move"
    );
  } finally {
    await close();
  }
});

test("a legacy TIE between last_seen_at and uninstalled_at is repaired", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await seedComponent(prisma, {
      id: "tied-1",
      externalId: "tied-1",
      lastSeenAt: INSTALLED_AT,
      uninstalledAt: null,
    });
    await seedComponent(prisma, {
      id: "zz-anchor",
      externalId: "zz-anchor",
      lastSeenAt: LATER_SCAN,
      uninstalledAt: null,
    });
    const lane = createSyncLaneSimulator(prisma);
    await lane.drain();

    await tombstoneAtTheSameInstant(prisma, "tied-1");
    const tied = await readRow(prisma, "tied-1");
    assert.equal(
      tied.lastSeenAt,
      tied.uninstalledAt,
      "fixture must actually TIE, or it does not cover the `<=` boundary"
    );
    await lane.drain();
    assert.deepEqual(
      lane.uninstallsDelivered,
      [],
      "precondition: a tied tombstone is behind the drained cursor"
    );

    assert.equal(
      await repairStrandedComponentTombstones(prisma, () => undefined),
      1,
      "a tied tombstone is stranded and must be repaired"
    );
    await lane.drain();
    assert.deepEqual(lane.uninstallsDelivered, ["tied-1"]);
  } finally {
    await close();
  }
});

test("a tombstone no current key can clear is reported, not churned, and blocks nothing", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await seedComponent(prisma, {
      id: "corrupt-1",
      externalId: "corrupt-1",
      lastSeenAt: INSTALLED_AT,
      uninstalledAt: "2099-01-01T00:00:00.000Z",
    });
    await seedComponent(prisma, {
      id: "good-2",
      externalId: "good-2",
      lastSeenAt: INSTALLED_AT,
      uninstalledAt: UNINSTALLED_AT,
    });

    const logs: string[] = [];
    assert.equal(
      await repairStrandedComponentTombstones(prisma, (m) => logs.push(m), 1),
      1,
      "only the repairable row counts as repaired"
    );
    assert.equal(
      (await readRow(prisma, "corrupt-1")).lastSeenAt,
      INSTALLED_AT,
      "a row the pass cannot converge must be left untouched, never half-repaired"
    );
    assert.ok(
      (await readRow(prisma, "good-2")).lastSeenAt !== INSTALLED_AT,
      "the healthy row behind it must still be repaired"
    );
    assert.ok(
      logs.some((line) => line.includes("could not be re-entered")),
      `the unrepairable row must be reported, not silently dropped; got ${JSON.stringify(logs)}`
    );

    const secondLogs: string[] = [];
    assert.equal(
      await repairStrandedComponentTombstones(
        prisma,
        (m) => secondLogs.push(m),
        1
      ),
      0,
      "a second run must not re-key the corrupt row — that would re-emit it every boot"
    );
  } finally {
    await close();
  }
});

test("a non-canonical timestamp is not silently misclassified, it is reported", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await seedComponent(prisma, {
      id: "noncanonical-skipped",
      externalId: "noncanonical-skipped",
      lastSeenAt: "2026-01-02T00:00:00Z",
      uninstalledAt: "2026-01-02T00:00:00.500Z",
    });
    await seedComponent(prisma, {
      id: "noncanonical-taken",
      externalId: "noncanonical-taken",
      lastSeenAt: "2026-01-01T00:00:00Z",
      uninstalledAt: UNINSTALLED_AT,
    });

    const logs: string[] = [];
    assert.equal(
      await repairStrandedComponentTombstones(prisma, (m) => logs.push(m)),
      0,
      "a row whose stored form cannot be ordered must not be re-keyed on a guess"
    );
    assert.equal(
      (await readRow(prisma, "noncanonical-skipped")).lastSeenAt,
      "2026-01-02T00:00:00Z",
      "the unclassifiable row must be left exactly as found"
    );
    assert.equal(
      (await readRow(prisma, "noncanonical-taken")).lastSeenAt,
      "2026-01-01T00:00:00Z",
      "an unguarded predicate would have re-keyed this row on a byte comparison"
    );
    assert.ok(
      logs.some((line) => line.includes("were not classified")),
      `an unclassifiable tombstone must be reported, never silently skipped; got ${JSON.stringify(logs)}`
    );
  } finally {
    await close();
  }
});

test("a right-width timestamp that is not a real instant is rejected, not repaired", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await seedComponent(prisma, {
      id: "impossible-month",
      externalId: "impossible-month",
      lastSeenAt: "2025-01-01T00:00:00.000Z",
      uninstalledAt: "2025-13-01T00:00:00.000Z",
    });

    const logs: string[] = [];
    assert.equal(
      await repairStrandedComponentTombstones(prisma, (m) => logs.push(m)),
      0,
      "a timestamp that is not a real instant must not be re-keyed as repaired"
    );
    assert.equal(
      (await readRow(prisma, "impossible-month")).lastSeenAt,
      "2025-01-01T00:00:00.000Z",
      "the row must be left exactly as found"
    );
    assert.ok(
      logs.some((line) => line.includes("were not classified")),
      `an unreadable tombstone must be reported, never silently skipped; got ${JSON.stringify(logs)}`
    );
  } finally {
    await close();
  }
});

test("an out-of-range day still repairs — both engines roll it to the same instant", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await seedComponent(prisma, {
      id: "rolling-day",
      externalId: "rolling-day",
      lastSeenAt: INSTALLED_AT,
      uninstalledAt: "2026-06-31T00:00:00.000Z",
    });

    assert.equal(
      await repairStrandedComponentTombstones(prisma, () => {}),
      1,
      "a rollover date is a real instant to both engines and must still be repaired"
    );
    assert.notEqual(
      (await readRow(prisma, "rolling-day")).lastSeenAt,
      INSTALLED_AT,
      "the repaired row must have been re-keyed above the lane"
    );
  } finally {
    await close();
  }
});

test("chunking repairs the whole population, with strictly ordered keys per chunk", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    const ids = ["chunk-1", "chunk-2", "chunk-3"];
    for (const id of ids) {
      await seedComponent(prisma, {
        id,
        externalId: id,
        lastSeenAt: INSTALLED_AT,
        uninstalledAt: null,
      });
    }

    const lane = createSyncLaneSimulator(prisma);
    await lane.drain();
    for (const id of ids) {
      await tombstoneWithoutAdvancingKey(prisma, id);
    }
    await lane.drain();
    assert.deepEqual(
      lane.uninstallsDelivered,
      [],
      "fixture must be genuinely stranded before the repair runs"
    );

    assert.equal(
      await repairStrandedComponentTombstones(prisma, () => undefined, 1),
      3,
      "the drain must repair every stranded row, not just the first chunk"
    );

    const keys = await Promise.all(
      ids.map(async (id) => (await readRow(prisma, id)).lastSeenAt)
    );
    const sorted = [...keys].sort();
    assert.equal(
      new Set(keys).size,
      3,
      `each chunk must reserve its own ordering key; got ${JSON.stringify(keys)}`
    );
    assert.deepEqual(
      keys,
      sorted,
      `keys must advance monotonically in repair order; got ${JSON.stringify(keys)}`
    );

    await lane.drain();
    assert.deepEqual([...lane.uninstallsDelivered].sort(), ids);
  } finally {
    await close();
  }
});

test("a non-positive chunk size is clamped rather than silently repairing nothing", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await seedComponent(prisma, {
      id: "clamped-1",
      externalId: "clamped-1",
      lastSeenAt: INSTALLED_AT,
      uninstalledAt: UNINSTALLED_AT,
    });

    assert.equal(
      await repairStrandedComponentTombstones(prisma, () => undefined, 0),
      1
    );
  } finally {
    await close();
  }
});

const FAILURE_DRAIN_IDS = [
  "fail-1",
  "fail-2",
  "fail-3",
  "fail-4",
  "fail-5",
  "fail-6",
];

const FAILURE_DRAIN_SCRIPT = [false, false, true, false, false, false];

test("a failing chunk steps aside for the healthy tail, and the cap counts CONSECUTIVE failures", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    for (const id of FAILURE_DRAIN_IDS) {
      await seedComponent(prisma, {
        id,
        externalId: id,
        lastSeenAt: INSTALLED_AT,
        uninstalledAt: UNINSTALLED_AT,
      });
    }

    let writes = 0;
    const scripted: ComponentTombstoneRepairDb = {
      read: (fn) => prisma.read(fn),
      write: (fn, token, opts) => {
        const succeeds = FAILURE_DRAIN_SCRIPT[writes] === true;
        writes += 1;
        return succeeds
          ? prisma.write(fn, token, opts)
          : Promise.reject(new Error("database is locked"));
      },
    };
    const logs: string[] = [];

    assert.equal(
      await repairStrandedComponentTombstones(scripted, (m) => logs.push(m), 1),
      1,
      "only the chunk whose write landed may be counted as repaired"
    );
    assert.equal(
      writes,
      6,
      "an interceding success must reset the consecutive-failure counter; the cap must not fire early"
    );
    assert.equal(
      logs.filter((line) => line.includes("database is locked")).length,
      5,
      `every failed chunk must be logged; got ${JSON.stringify(logs)}`
    );

    const keys = await Promise.all(
      FAILURE_DRAIN_IDS.map(
        async (id) => (await readRow(prisma, id)).lastSeenAt
      )
    );
    assert.deepEqual(
      keys.map((key) => key === INSTALLED_AT),
      FAILURE_DRAIN_SCRIPT.map((succeeded) => !succeeded),
      `only the succeeding chunk's row may have moved; got ${JSON.stringify(keys)}`
    );
  } finally {
    await close();
  }
});

const REPAIR_CURSOR_AHEAD = "2030-01-01T00:00:00.000Z";
const REPAIR_DELETED_CURSOR_ROW_ID = "iss10027-repair-deleted-row";

async function seedDurableCursorAheadOfClock(
  prisma: DesktopPrisma
): Promise<void> {
  await seedComponent(prisma, {
    id: REPAIR_DELETED_CURSOR_ROW_ID,
    externalId: REPAIR_DELETED_CURSOR_ROW_ID,
    lastSeenAt: REPAIR_CURSOR_AHEAD,
    uninstalledAt: null,
  });
  await prisma.write((client) =>
    client.$executeRawUnsafe(
      `INSERT INTO sync_state
         (source_key, observed_top_updated_at, observed_ids_at_top_updated_at, updated_at)
       VALUES ($1, $2, '[]', $3)`,
      buildAgentComponentSyncSourceKey("compute-target-iss10027"),
      REPAIR_CURSOR_AHEAD,
      INSTALLED_AT
    )
  );
  await prisma.write((client) =>
    client.$executeRawUnsafe(
      "DELETE FROM agent_components WHERE id = $1",
      REPAIR_DELETED_CURSOR_ROW_ID
    )
  );
}

test("the repair clears a durable cursor whose row was deleted", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await seedComponent(prisma, {
      id: "cursor-stranded-1",
      externalId: "cursor-stranded-1",
      lastSeenAt: INSTALLED_AT,
      uninstalledAt: UNINSTALLED_AT,
    });
    await seedDurableCursorAheadOfClock(prisma);

    assert.deepEqual(
      await idsFromCursor(prisma, REPAIR_CURSOR_AHEAD, ""),
      [],
      "precondition: the durable cursor sits past every surviving row"
    );

    assert.equal(
      await repairStrandedComponentTombstones(prisma, () => undefined),
      1
    );

    const repaired = await readRow(prisma, "cursor-stranded-1");
    assert.ok(
      repaired.lastSeenAt !== null && repaired.lastSeenAt > REPAIR_CURSOR_AHEAD,
      `the repair must key the row above the DURABLE cursor, not just the surviving table maximum; got ${repaired.lastSeenAt}`
    );
    assert.deepEqual(
      await idsFromCursor(prisma, REPAIR_CURSOR_AHEAD, ""),
      ["cursor-stranded-1"],
      "the repaired uninstall must re-enter the lane from the durable cursor position"
    );
  } finally {
    await close();
  }
});

test("the boot-maintenance chain actually runs the repair", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await seedComponent(prisma, {
      id: "boot-wired-1",
      externalId: "boot-wired-1",
      lastSeenAt: INSTALLED_AT,
      uninstalledAt: UNINSTALLED_AT,
    });

    await startBootMaintenance(prisma, () => undefined);

    const repaired = await readRow(prisma, "boot-wired-1");
    assert.ok(
      repaired.lastSeenAt !== null && repaired.lastSeenAt > UNINSTALLED_AT,
      `the boot chain must repair the stranded row; got ${repaired.lastSeenAt}`
    );
  } finally {
    await close();
  }
});
