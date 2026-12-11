import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Node, SourceFile } from "typescript6";
import {
  createSourceFile,
  forEachChild,
  isCallExpression,
  isIdentifier,
  isPropertyAssignment,
  ScriptKind,
  ScriptTarget,
} from "typescript6";
import { describe, it } from "vitest";
import {
  callDbHostOp,
  PRISMA_SHRINK_MEMORY_OP,
} from "../src/main/database/db-host/db-host-invoke-dispatch.js";
import {
  BOUNDED_READ_OPS,
  DB_HOST_EXCLUSIVE_OP,
} from "../src/main/database/db-host/db-host-op-lane-registry.js";
import {
  createDbHostOpLanes,
  HEAVY_STORE_OPS,
} from "../src/main/database/db-host/db-host-op-lanes.js";
import { SKILL_SHADOW_INVENTORY_REPAIR_OP } from "../src/main/database/skill-shadow-inventory-repair-boundary.js";
import { createWriteQueue } from "../src/main/database/write-queue.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const BOOM = /boom/;
const HEAVY_STORE_KEY = [...HEAVY_STORE_OPS][0] as string;
const BOUNDED_OP = [...BOUNDED_READ_OPS][0] as string;
const UNGATED_OP = "lane-test.ungated";
const EVERY_CONNECTION = 3;

describe("the exclusive lane announces a settled heavy op", () => {
  it("fires once per heavy store op, and never for a bounded or ungated one", async () => {
    let settled = 0;
    const lanes = createDbHostOpLanes({
      onExclusiveSettled: () => {
        settled += 1;
      },
    });

    await lanes.runStoreOp(HEAVY_STORE_KEY, () => Promise.resolve("heavy"));
    assert.equal(settled, 1);

    await lanes.runInvokeOp(BOUNDED_OP, () => Promise.resolve("bounded"));
    await lanes.runInvokeOp(UNGATED_OP, () => Promise.resolve("ungated"));
    await lanes.runStoreOp(SKILL_SHADOW_INVENTORY_REPAIR_OP, () =>
      Promise.resolve("cheap store op")
    );
    assert.equal(
      settled,
      1,
      "only the EXCLUSIVE lane reclaims; the interactive lanes keep their cache"
    );

    await lanes.runExclusive(() => Promise.resolve(DB_HOST_EXCLUSIVE_OP));
    assert.equal(settled, 2);
  });

  it("fires for a heavy op that threw, which still touched pages", async () => {
    let settled = 0;
    const lanes = createDbHostOpLanes({
      onExclusiveSettled: () => {
        settled += 1;
      },
    });

    await assert.rejects(
      lanes.runStoreOp(HEAVY_STORE_KEY, () =>
        Promise.reject(new Error("boom"))
      ),
      BOOM
    );

    assert.equal(settled, 1);
  });

  it("leaves the lanes routing unchanged when no hook is wired", async () => {
    const lanes = createDbHostOpLanes();
    assert.equal(
      await lanes.runStoreOp(HEAVY_STORE_KEY, () => Promise.resolve("heavy")),
      "heavy"
    );
  });
});

describe("the op path the hook sends", () => {
  it("resolves against a real store and shrinks every connection", async () => {
    const passes: number[] = [];
    const { prisma, close } = await openTestPrisma(createWriteQueue(), {
      readerPoolSize: EVERY_CONNECTION - 1,
      idleShrinkIntervalMs: 60_000,
      onShrinkMemory: (shrunk) => passes.push(shrunk),
    });
    try {
      await callDbHostOp({ prisma }, PRISMA_SHRINK_MEMORY_OP, []);
      assert.deepEqual(passes, [EVERY_CONNECTION]);
    } finally {
      await close();
    }
  });
});

describe("db-host-worker wiring", () => {
  it("hands createDbHostOpLanes a hook that sends the shrink op to the store", () => {
    const source = parse(WORKER_PATH);
    const lanesCall = findCallTo(source, LANES_FACTORY);
    assert.ok(lanesCall, `db-host-worker.ts must call ${LANES_FACTORY}`);

    const hook = findProperty(lanesCall, source, EXCLUSIVE_SETTLED_PROPERTY);
    assert.ok(
      hook,
      `${EXCLUSIVE_SETTLED_PROPERTY} must be wired, or a heavy op never reclaims`
    );

    const used = identifiersUnder(hook, source);
    assert.ok(
      used.includes(SHRINK_OP_IDENTIFIER),
      `the hook must send ${SHRINK_OP_IDENTIFIER}`
    );
    assert.ok(
      used.includes(STORE_CLIENT_IDENTIFIER),
      `the hook must reach the store through ${STORE_CLIENT_IDENTIFIER}`
    );
  });
});

const DB_HOST_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../src/main/database/db-host"
);
const WORKER_PATH = path.join(DB_HOST_DIR, "db-host-worker.ts");
const LANES_FACTORY = "createDbHostOpLanes";
const EXCLUSIVE_SETTLED_PROPERTY = "onExclusiveSettled";
const SHRINK_OP_IDENTIFIER = "PRISMA_SHRINK_MEMORY_OP";
const STORE_CLIENT_IDENTIFIER = "storeClient";

function parse(file: string): SourceFile {
  return createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ScriptTarget.Latest,
    true,
    ScriptKind.TS
  );
}

function findCallTo(source: SourceFile, name: string): Node | null {
  let found: Node | null = null;
  const visit = (node: Node): void => {
    if (found !== null) {
      return;
    }
    if (
      isCallExpression(node) &&
      isIdentifier(node.expression) &&
      node.expression.text === name
    ) {
      found = node;
      return;
    }
    forEachChild(node, visit);
  };
  forEachChild(source, visit);
  return found;
}

function findProperty(
  root: Node,
  source: SourceFile,
  name: string
): Node | null {
  let found: Node | null = null;
  const visit = (node: Node): void => {
    if (found !== null) {
      return;
    }
    if (isPropertyAssignment(node) && node.name.getText(source) === name) {
      found = node;
      return;
    }
    forEachChild(node, visit);
  };
  forEachChild(root, visit);
  return found;
}

function identifiersUnder(root: Node, source: SourceFile): string[] {
  const names: string[] = [];
  const visit = (node: Node): void => {
    if (isIdentifier(node)) {
      names.push(node.getText(source));
    }
    forEachChild(node, visit);
  };
  forEachChild(root, visit);
  return names;
}
