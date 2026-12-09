import assert from "node:assert/strict";
import { join } from "node:path";
import ts from "typescript6";
import { describe, test } from "vitest";
import { createPostBootMaintenance } from "../src/main/dashboard/post-boot-maintenance.js";
import { SKILL_SHADOW_INVENTORY_REPAIR_OP } from "../src/main/database/skill-shadow-inventory-repair-boundary.js";
import { forEachNode, parseTypeScriptFile } from "./helpers/ts-ast.js";

const REBUILD_STARTED = "listStaleRevisionSessions";
const REPAIR = SKILL_SHADOW_INVENTORY_REPAIR_OP;

describe("ISS-5260 post-boot chain runs the inventory repair before the rebuild", () => {
  test("the repair is invoked, and invoked before the rebuild reads stale sessions", async () => {
    const { calls, maintenance } = buildMaintenance();

    await maintenance.runPostBootMaintenance(1);

    assert.ok(
      calls.includes(REPAIR),
      `the post-boot chain must invoke the "${SKILL_SHADOW_INVENTORY_REPAIR_OP}" store op — without it a phantom command row survives every boot and the Commands tab keeps rendering a component with no definition and no invocations`
    );
    assert.ok(
      calls.includes(REBUILD_STARTED),
      "the rebuild must still run — this test is only meaningful if both passes execute"
    );
    assert.ok(
      calls.indexOf(REPAIR) < calls.indexOf(REBUILD_STARTED),
      `the repair must run BEFORE the rebuild so the sessions it parks are re-derived by the very next pass; observed order: ${calls.join(" -> ")}`
    );
  });

  test("a generation cancelled during the repair does not start the rebuild", async () => {
    const { calls, maintenance } = buildMaintenance({
      cancelAfterRepair: true,
    });

    await maintenance.runPostBootMaintenance(1);

    assert.ok(calls.includes(REPAIR));
    assert.ok(
      !calls.includes(REBUILD_STARTED),
      "a cancelled generation must not proceed into the rebuild"
    );
  });
});

describe("ISS-5260 the repair store op is registered in the db host", () => {
  test("the store-op table registers the key the boundary invokes", () => {
    const source = parseTypeScriptFile(
      join(import.meta.dirname, "../src/main/database/db-host/db-store-ops.ts")
    );
    let registered = false;
    forEachNode(source, (node) => {
      if (
        ts.isPropertyAssignment(node) &&
        ts.isStringLiteral(node.name) &&
        node.name.text === SKILL_SHADOW_INVENTORY_REPAIR_OP
      ) {
        registered = true;
      }
    });
    assert.ok(
      registered,
      `db-store-ops.ts must register the "${SKILL_SHADOW_INVENTORY_REPAIR_OP}" store op — the maintenance chain invokes it by key, and an unregistered key throws only on a real boot`
    );
  });
});

function buildMaintenance(options: { cancelAfterRepair?: boolean } = {}): {
  calls: string[];
  maintenance: ReturnType<typeof createPostBootMaintenance>;
} {
  const calls: string[] = [];
  let cancelled = false;
  const agentDatabase = {
    listStaleRevisionSessions: () => {
      calls.push(REBUILD_STARTED);
      return Promise.resolve([]);
    },
    sessions: { invalidateHistoricalDetails: () => undefined },
  };
  const invokeStoreOp = (name: string): Promise<unknown> => {
    if (name !== REPAIR) {
      return Promise.resolve(undefined);
    }
    calls.push(REPAIR);
    if (options.cancelAfterRepair) {
      cancelled = true;
    }
    return Promise.resolve({ deletedComponents: 1, markedSessions: 2 });
  };
  const maintenance = createPostBootMaintenance({
    agentDatabase: agentDatabase as never,
    cooperativeDelay: () => Promise.resolve(),
    getCollectors: () => [],
    getHistoricalParseRunner: () => null,
    getWindow: () => null,
    invokeStoreOp,
    isDbHostUnderMemoryPressure: () => false,
    isMaintenanceActive: () => !cancelled,
    log: () => undefined,
    resolveComputeTargetId: () => null,
    setMaintenancePhase: () => undefined,
  });
  return { calls, maintenance };
}
