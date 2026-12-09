import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ComponentResolvedState } from "@repo/api/src/types/agent-component";
import { AgentComponentInvocationKind } from "@repo/api/src/types/agent-component-invocation";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type RehearsalBootChainResult,
  runRehearsalBootChain,
  UNSERVED_STORE_OP_VIOLATION,
} from "../scripts/rehearsal-boot-chain.js";
import {
  openRehearsalDb,
  stageCorpusIntoTemp,
} from "../scripts/rehearsal-build-store.js";
import { ACTIVITY_SEGMENT_BACKFILL_STORE_OP } from "../src/main/database/activity-segment-backfill-contract.js";
import { ARTIFACT_LINK_BACKFILL_STORE_OP } from "../src/main/database/artifact-link-backfill-contract.js";
import type { DbStoreOpsDeps } from "../src/main/database/db-host/db-store-ops.js";
import { DEFINITION_WRITE_BACKFILL_STORE_OP } from "../src/main/database/definition-write-backfill-contract.js";
import { SESSION_LIST_TRACE_BACKFILL_STORE_OP } from "../src/main/database/session-list-trace-maintenance-contract.js";
import { SKILL_SHADOW_INVENTORY_REPAIR_OP } from "../src/main/database/skill-shadow-inventory-repair-boundary.js";
import type { SqliteAgentDatabase } from "../src/main/database/sqlite.js";

const traceRepair = vi.hoisted(() => ({ failOneSession: false }));
const productionBodiesRun = vi.hoisted(() => new Set<string>());

vi.mock("electron", () => {
  throw new Error("the rehearsal boot chain loaded electron");
});

vi.mock(
  "../src/main/database/db-host/db-store-ops.js",
  async (importOriginal) => {
    const real =
      await importOriginal<
        typeof import("../src/main/database/db-host/db-store-ops.js")
      >();
    const contract = await import(
      "../src/main/database/session-list-trace-maintenance-contract.js"
    );
    return {
      ...real,
      createDbStoreOps: (deps: DbStoreOpsDeps) => {
        const ops = Object.fromEntries(
          Object.entries(real.createDbStoreOps(deps)).map(([name, body]) => [
            name,
            async (...args: Parameters<typeof body>) => {
              const result = await body(...args);
              productionBodiesRun.add(name);
              return result;
            },
          ])
        );
        if (!traceRepair.failOneSession) {
          return ops;
        }
        return {
          ...ops,
          [contract.SESSION_LIST_TRACE_BACKFILL_STORE_OP]: () =>
            Promise.resolve({ failed: 1, repaired: 0, scanned: 1 }),
        };
      },
    };
  }
);

const tempDirs: string[] = [];

afterEach(async () => {
  traceRepair.failOneSession = false;
  productionBodiesRun.clear();
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

describe("runRehearsalBootChain over an empty store", () => {
  it("serves every store op the production chain invokes and reads the rebuild it ran", async () => {
    const { outcome, violations } = await runOverEmptyStore();

    expect(
      violations.filter((violation) =>
        violation.startsWith(UNSERVED_STORE_OP_VIOLATION)
      )
    ).toEqual([]);
    expect(
      violations.some((violation) =>
        violation.includes(`"${ARTIFACT_LINK_BACKFILL_STORE_OP}" failed`)
      )
    ).toBe(true);
    expect(outcome.staleTotal).toBe(0);
    expect(outcome.errors).toBe(0);
  });

  it("runs production's body for each transcript store op", async () => {
    await runOverEmptyStore();

    expect([...productionBodiesRun]).toEqual(
      expect.arrayContaining([
        ARTIFACT_LINK_BACKFILL_STORE_OP,
        ACTIVITY_SEGMENT_BACKFILL_STORE_OP,
        DEFINITION_WRITE_BACKFILL_STORE_OP,
      ])
    );
  });

  it("reports a session the trace repair failed, though the chain moves on", async () => {
    traceRepair.failOneSession = true;

    const { violations } = await runOverEmptyStore();

    expect(
      violations.some((violation) =>
        violation.includes(`"${SESSION_LIST_TRACE_BACKFILL_STORE_OP}" failed`)
      )
    ).toBe(true);
  });
});

describe("runRehearsalBootChain and the skill-shadow inventory repair", () => {
  it("reports a repair whose SQL fails, though the chain moves on", async () => {
    const { violations } = await runOverEmptyStore({
      before: (db) =>
        db.run(
          "ALTER TABLE agent_components RENAME COLUMN content TO content_renamed"
        ),
    });

    expect(skillRepairViolations(violations)).toHaveLength(1);
  });

  it("records no violation when the repair has nothing to repair", async () => {
    const { violations } = await runOverEmptyStore();

    expect(productionBodiesRun.has(SKILL_SHADOW_INVENTORY_REPAIR_OP)).toBe(
      true
    );
    expect(skillRepairViolations(violations)).toEqual([]);
  });

  it("records no violation when the repair deletes a phantom command", async () => {
    let commandKeys: string[] = [];
    const { violations } = await runOverEmptyStore({
      before: (db) => seedPhantomCommand(db),
      after: async (db) => {
        commandKeys = await liveComponentKeys(
          db,
          AgentComponentInvocationKind.Command
        );
      },
    });

    expect(commandKeys).toEqual([]);
    expect(skillRepairViolations(violations)).toEqual([]);
  });
});

async function runOverEmptyStore(
  hooks: {
    before?: (db: SqliteAgentDatabase) => Promise<unknown>;
    after?: (db: SqliteAgentDatabase) => Promise<unknown>;
  } = {}
): Promise<RehearsalBootChainResult> {
  const storeDir = mkdtempSync(join(tmpdir(), "iss5470-boot-chain-store-"));
  tempDirs.push(storeDir);
  const stagingDir = stageCorpusIntoTemp();
  tempDirs.push(stagingDir);
  const db = await openRehearsalDb(storeDir);
  try {
    await hooks.before?.(db);
    const result = await runRehearsalBootChain({
      db,
      stagingDir,
      log: () => undefined,
    });
    await hooks.after?.(db);
    return result;
  } finally {
    await db.close();
  }
}

function skillRepairViolations(violations: string[]): string[] {
  return violations.filter((violation) =>
    violation.includes(`"${SKILL_SHADOW_INVENTORY_REPAIR_OP}" failed`)
  );
}

async function seedPhantomCommand(db: SqliteAgentDatabase): Promise<void> {
  const insert = `INSERT INTO agent_components
       (id, component_kind, external_id, component_key, resolved_state,
        content, first_seen_at, last_seen_at)
     VALUES ($1, $2, $3, $3, $4, $5, $6, $6)`;
  const seenAt = "2026-08-05T17:00:00.000Z";
  await db.run(
    insert,
    "component-skill-x",
    AgentComponentInvocationKind.Skill,
    "x",
    ComponentResolvedState.Resolved,
    "---\nname: x\n---\nDo the thing.\n",
    seenAt
  );
  await db.run(
    insert,
    "component-command-x",
    AgentComponentInvocationKind.Command,
    "/x",
    ComponentResolvedState.Unresolved,
    null,
    seenAt
  );
}

function liveComponentKeys(
  db: SqliteAgentDatabase,
  componentKind: AgentComponentInvocationKind
): Promise<string[]> {
  return db.prisma.client
    .$queryRawUnsafe<{ component_key: string }[]>(
      "SELECT component_key FROM agent_components WHERE component_kind = $1 AND uninstalled_at IS NULL",
      componentKind
    )
    .then((rows) => rows.map((row) => row.component_key));
}
