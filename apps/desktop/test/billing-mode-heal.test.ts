import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { healUnknownBillingModes } from "../src/main/database/billing-mode-heal.js";
import type { PrismaClient } from "../src/main/database/generated/client.js";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";
import type { WriteQueueRunOptions } from "../src/main/database/write-queue.js";
import { openTestDb } from "./agent-db-test-utils.js";
import {
  HEAL_COMPLETE_RE,
  HEAL_FAILED_COPILOT_RE,
  HEAL_T0,
  HEAL_T1,
  type HealTestDb,
  insertSession,
  LOCKED_REASON_RE,
  RESTAMPED_ONE_RE,
  readBillingMode,
} from "./billing-mode-heal-test-helpers.js";

const CURSOR_AFTER_IMPORT = "2026-06-02T00:00:00.000Z";
const INTERLOPER_ID = "s-zz-interloper";
const INTERLOPER_UPDATED_AT = "2099-01-01T00:00:00.000Z";

async function readUpdatedAt(
  db: HealTestDb,
  id: string
): Promise<string | null> {
  const [row] = await db.prisma.client.$queryRawUnsafe<
    { updated_at: string | null }[]
  >("SELECT updated_at FROM sessions WHERE id = $1", id);
  return row.updated_at;
}

function afterFirstWrite(
  prisma: DesktopPrisma,
  hook: () => Promise<void>
): DesktopPrisma {
  let fired = false;
  return {
    ...prisma,
    write: async <T>(
      fn: (client: PrismaClient) => Promise<T>,
      token?: string,
      opts?: WriteQueueRunOptions
    ): Promise<T> => {
      const result = await prisma.write(fn, token, opts);
      if (!fired) {
        fired = true;
        await hook();
      }
      return result;
    },
  };
}

function beforeFirstWrite(
  prisma: DesktopPrisma,
  hook: () => Promise<void>
): DesktopPrisma {
  let fired = false;
  return {
    ...prisma,
    write: async <T>(
      fn: (client: PrismaClient) => Promise<T>,
      token?: string,
      opts?: WriteQueueRunOptions
    ): Promise<T> => {
      if (!fired) {
        fired = true;
        await hook();
      }
      return await prisma.write(fn, token, opts);
    },
  };
}

function failFirstWrite(prisma: DesktopPrisma): DesktopPrisma {
  let failed = false;
  return {
    ...prisma,
    write: <T>(
      fn: (client: PrismaClient) => Promise<T>,
      token?: string,
      opts?: WriteQueueRunOptions
    ): Promise<T> => {
      if (failed) {
        return prisma.write(fn, token, opts);
      }
      failed = true;
      return Promise.reject(new Error("database is locked"));
    },
  };
}

const RESTAMPED_TWO_RE = /re-stamped 2 session\(s\)/;
const RESTAMPED_THREE_RE = /re-stamped 3 session\(s\)/;

test("ISS-4869: the heal re-stamps unknown rows and re-queues them past the cursor", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "billing-heal-"));
  const db = await openTestDb(dir);
  try {
    await insertSession(db, {
      id: "s-legacy",
      harness: "copilot",
      billingMode: "unknown",
    });
    await insertSession(db, {
      id: "s-null",
      harness: "copilot",
      billingMode: null,
    });
    await insertSession(db, {
      id: "s-settled",
      harness: "copilot",
      billingMode: "api",
    });

    const beforeHeal = await db.syncSource.listUpdatedSessionCursorRows(
      CURSOR_AFTER_IMPORT,
      []
    );
    assert.deepEqual(beforeHeal, [], "cursor must start past the corpus");

    await healUnknownBillingModes(db.prisma, () => undefined);

    assert.equal(await readBillingMode(db, "s-legacy"), "copilot_seat");
    assert.equal(await readBillingMode(db, "s-null"), "copilot_seat");
    assert.equal(
      await readBillingMode(db, "s-settled"),
      "api",
      "a stored definite mode is never overwritten"
    );

    const requeued = await db.syncSource.listUpdatedSessionCursorRows(
      CURSOR_AFTER_IMPORT,
      []
    );
    assert.deepEqual(
      requeued.map((row) => row.id).sort(),
      ["s-legacy", "s-null"],
      "only the healed rows are re-queued"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-4869: the heal is convergent — a second pass re-queues nothing", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "billing-heal-idem-"));
  const db = await openTestDb(dir);
  try {
    await insertSession(db, {
      id: "s-legacy",
      harness: "copilot",
      billingMode: "unknown",
    });

    const firstLogs: string[] = [];
    await healUnknownBillingModes(db.prisma, (m) => firstLogs.push(m));
    const [firstPass] = await db.syncSource.listUpdatedSessionCursorRows(
      CURSOR_AFTER_IMPORT,
      []
    );
    assert.equal(firstPass.id, "s-legacy");
    const watermarkAfterFirst = firstPass.updated_at;
    assert.equal(firstLogs.length, 1, "first pass must report work done");

    const secondLogs: string[] = [];
    await healUnknownBillingModes(db.prisma, (m) => secondLogs.push(m));
    assert.deepEqual(secondLogs, [], "a converged corpus must do no work");
    const [secondPass] = await db.syncSource.listUpdatedSessionCursorRows(
      CURSOR_AFTER_IMPORT,
      []
    );
    assert.equal(
      secondPass.updated_at,
      watermarkAfterFirst,
      "a converged row must not be re-bumped"
    );
    assert.equal(await readBillingMode(db, "s-legacy"), "copilot_seat");
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-4869: a row whose harness cannot be classified is left eligible", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "billing-heal-skip-"));
  const db = await openTestDb(dir);
  try {
    await insertSession(db, {
      id: "s-unclassifiable",
      harness: "some-future-harness",
      billingMode: "unknown",
    });
    await insertSession(db, {
      id: "s-no-harness",
      harness: null,
      billingMode: "unknown",
    });

    const logs: string[] = [];
    await healUnknownBillingModes(db.prisma, (m) => logs.push(m));

    assert.equal(await readBillingMode(db, "s-unclassifiable"), "unknown");
    assert.equal(await readBillingMode(db, "s-no-harness"), "unknown");
    assert.deepEqual(logs, [], "no rows healed must report no work");
    const requeued = await db.syncSource.listUpdatedSessionCursorRows(
      CURSOR_AFTER_IMPORT,
      []
    );
    assert.deepEqual(requeued, [], "nothing unclassifiable may be re-queued");
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-4869: each harness is stamped with its OWN detected mode in one pass", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "billing-heal-multi-"));
  const db = await openTestDb(dir);
  try {
    await insertSession(db, {
      id: "s-copilot",
      harness: "copilot",
      billingMode: "unknown",
    });
    await insertSession(db, {
      id: "s-cursor",
      harness: "cursor",
      billingMode: null,
    });
    await insertSession(db, {
      id: "s-opencode",
      harness: "opencode",
      billingMode: null,
    });

    const logs: string[] = [];
    await healUnknownBillingModes(db.prisma, (m) => logs.push(m));

    assert.equal(await readBillingMode(db, "s-copilot"), "copilot_seat");
    assert.equal(await readBillingMode(db, "s-cursor"), "cursor_pro");
    assert.equal(await readBillingMode(db, "s-opencode"), null);

    assert.equal(logs.length, 1, "one completion log for the whole pass");
    assert.match(logs[0], RESTAMPED_TWO_RE);

    const requeued = await db.syncSource.listUpdatedSessionCursorRows(
      CURSOR_AFTER_IMPORT,
      []
    );
    assert.deepEqual(
      requeued.map((row) => row.id).sort(),
      ["s-copilot", "s-cursor"],
      "every harness's healed rows reach the sync lane"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-4869/FEA-3485: a multi-chunk heal drains the set and staggers each chunk", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "billing-heal-chunk-"));
  const db = await openTestDb(dir);
  try {
    for (const id of ["s-a", "s-b", "s-c"]) {
      await insertSession(db, {
        id,
        harness: "copilot",
        billingMode: "unknown",
      });
    }

    const logs: string[] = [];
    await healUnknownBillingModes(db.prisma, (m) => logs.push(m), 2);

    assert.match(
      logs[0],
      RESTAMPED_THREE_RE,
      "every row is healed exactly once"
    );
    for (const id of ["s-a", "s-b", "s-c"]) {
      assert.equal(await readBillingMode(db, id), "copilot_seat");
    }

    const requeued = await db.syncSource.listUpdatedSessionCursorRows(
      CURSOR_AFTER_IMPORT,
      []
    );
    assert.equal(requeued.length, 3, "all three reach the sync lane");

    const stamps = requeued.map((row) => row.updated_at);
    assert.equal(new Set(stamps).size, 2, "each chunk gets its OWN updated_at");
    const top = [...stamps].sort().at(-1);
    assert.equal(
      stamps.filter((stamp) => stamp === top).length,
      1,
      "the top-timestamp group is bounded to the final chunk"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-4869: a failed chunk leaves its rows eligible and uncounted", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "billing-heal-fail-"));
  const db = await openTestDb(dir);
  try {
    await insertSession(db, {
      id: "s-legacy",
      harness: "copilot",
      billingMode: "unknown",
    });

    const failing: typeof db.prisma = {
      ...db.prisma,
      write: () => Promise.reject(new Error("database is locked")),
    };
    const logs: string[] = [];
    await healUnknownBillingModes(failing, (m) => logs.push(m));

    assert.equal(logs.length, 1, "the failure is reported, and nothing else");
    assert.match(logs[0], HEAL_FAILED_COPILOT_RE);
    assert.match(logs[0], LOCKED_REASON_RE);
    assert.doesNotMatch(
      logs[0],
      HEAL_COMPLETE_RE,
      "a failed chunk is not counted as healed"
    );

    assert.equal(await readBillingMode(db, "s-legacy"), "unknown");
    const requeued = await db.syncSource.listUpdatedSessionCursorRows(
      CURSOR_AFTER_IMPORT,
      []
    );
    assert.deepEqual(requeued, [], "a failed heal re-queues nothing");
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-5259: a row inserted BETWEEN chunks is outside the pass's bounded set", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "billing-heal-interloper-"));
  const db = await openTestDb(dir);
  try {
    for (const id of ["s-a", "s-b", "s-c"]) {
      await insertSession(db, {
        id,
        harness: "copilot",
        billingMode: "unknown",
      });
    }

    const insertInterloper = () =>
      db.run(
        `INSERT INTO sessions (id, status, started_at, ended_at, updated_at, billing_mode, harness)
         VALUES ($1, 'running', $2, NULL, $3, 'unknown', 'copilot')`,
        INTERLOPER_ID,
        HEAL_T0,
        INTERLOPER_UPDATED_AT
      );

    await healUnknownBillingModes(
      afterFirstWrite(db.prisma, insertInterloper),
      () => undefined,
      1
    );

    for (const id of ["s-a", "s-b", "s-c"]) {
      assert.equal(
        await readBillingMode(db, id),
        "copilot_seat",
        "every row that predated the pass is still healed"
      );
    }
    assert.equal(
      await readBillingMode(db, INTERLOPER_ID),
      "unknown",
      "a row written after the pass started is not re-classified by it"
    );
    assert.equal(
      await readUpdatedAt(db, INTERLOPER_ID),
      INTERLOPER_UPDATED_AT,
      "and its newer updated_at is never rolled back to the pass watermark"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-5259: the drain never re-visits a row behind its keyset bound", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "billing-heal-keyset-"));
  const db = await openTestDb(dir);
  try {
    for (const id of ["s-a", "s-b", "s-c"]) {
      await insertSession(db, {
        id,
        harness: "copilot",
        billingMode: "unknown",
      });
    }

    const reopenLowestRow = () =>
      db.run(
        "UPDATE sessions SET billing_mode = 'unknown', updated_at = $1 WHERE id = $2",
        HEAL_T1,
        "s-a"
      );

    const logs: string[] = [];
    await healUnknownBillingModes(
      afterFirstWrite(db.prisma, reopenLowestRow),
      (m) => logs.push(m),
      1
    );

    assert.equal(
      await readBillingMode(db, "s-a"),
      "unknown",
      "the re-opened row behind the bound is never scanned again"
    );
    for (const id of ["s-b", "s-c"]) {
      assert.equal(
        await readBillingMode(db, id),
        "copilot_seat",
        "and the drain still reaches everything ahead of the bound"
      );
    }
    assert.match(
      logs[0],
      RESTAMPED_THREE_RE,
      "three rows, three re-stamps — no row is visited twice"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-5259: a failed chunk is skipped, not left blocking the rows behind it", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "billing-heal-starve-"));
  const db = await openTestDb(dir);
  try {
    for (const id of ["s-a", "s-b", "s-c"]) {
      await insertSession(db, {
        id,
        harness: "copilot",
        billingMode: "unknown",
      });
    }

    const logs: string[] = [];
    await healUnknownBillingModes(
      failFirstWrite(db.prisma),
      (m) => logs.push(m),
      1
    );

    assert.equal(
      await readBillingMode(db, "s-a"),
      "unknown",
      "the failed chunk's own row is not counted as healed"
    );
    for (const id of ["s-b", "s-c"]) {
      assert.equal(
        await readBillingMode(db, id),
        "copilot_seat",
        "and the rows behind it are still reached in the same pass"
      );
    }
    assert.match(logs[0], HEAL_FAILED_COPILOT_RE);
    assert.match(logs[0], LOCKED_REASON_RE);
    assert.equal(logs.length, 2, "one failure report, one completion report");
    assert.match(logs[1], RESTAMPED_TWO_RE, "only the two survivors counted");

    const secondLogs: string[] = [];
    await healUnknownBillingModes(db.prisma, (m) => secondLogs.push(m), 1);
    assert.equal(await readBillingMode(db, "s-a"), "copilot_seat");
    assert.equal(secondLogs.length, 1);
    assert.match(secondLogs[0], RESTAMPED_ONE_RE);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-5259: a row that moves between the chunk read and its write is skipped", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "billing-heal-window-"));
  const db = await openTestDb(dir);
  try {
    for (const id of ["s-a", "s-b", "s-c"]) {
      await insertSession(db, {
        id,
        harness: "copilot",
        billingMode: "unknown",
      });
    }

    const moveRowsUnderThePass = async () => {
      await db.run(
        "UPDATE sessions SET updated_at = $1 WHERE id = $2",
        INTERLOPER_UPDATED_AT,
        "s-a"
      );
      await db.run(
        "UPDATE sessions SET billing_mode = 'api' WHERE id = $1",
        "s-b"
      );
    };

    const logs: string[] = [];
    await healUnknownBillingModes(
      beforeFirstWrite(db.prisma, moveRowsUnderThePass),
      (m) => logs.push(m),
      3
    );

    assert.equal(
      await readBillingMode(db, "s-a"),
      "unknown",
      "a row bumped past the boundary mid-chunk is no longer a target"
    );
    assert.equal(
      await readUpdatedAt(db, "s-a"),
      INTERLOPER_UPDATED_AT,
      "and its newer watermark is never rolled back to the pass's"
    );
    assert.equal(
      await readBillingMode(db, "s-b"),
      "api",
      "a mode settled mid-chunk is never overwritten by the pass"
    );
    assert.equal(await readBillingMode(db, "s-c"), "copilot_seat");
    assert.match(logs[0], RESTAMPED_ONE_RE, "only the still-valid row counts");
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-5259: a legacy row with a NULL updated_at is inside the bounded set", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "billing-heal-nullts-"));
  const db = await openTestDb(dir);
  try {
    await db.run(
      `INSERT INTO sessions (id, status, started_at, ended_at, updated_at, billing_mode, harness)
       VALUES ($1, 'completed', $2, $3, NULL, 'unknown', 'copilot')`,
      "s-null-updated-at",
      HEAL_T0,
      HEAL_T1
    );
    await insertSession(db, {
      id: "s-stamped",
      harness: "copilot",
      billingMode: "unknown",
    });

    const logs: string[] = [];
    await healUnknownBillingModes(db.prisma, (m) => logs.push(m));

    assert.equal(
      await readBillingMode(db, "s-null-updated-at"),
      "copilot_seat",
      "a NULL updated_at must not strand the row outside the pass boundary"
    );
    assert.equal(await readBillingMode(db, "s-stamped"), "copilot_seat");
    assert.match(logs[0], RESTAMPED_TWO_RE);

    const requeued = await db.syncSource.listUpdatedSessionCursorRows(
      CURSOR_AFTER_IMPORT,
      []
    );
    assert.deepEqual(
      requeued.map((row) => row.id).sort(),
      ["s-null-updated-at", "s-stamped"],
      "the previously-invisible row now reaches the sync lane"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
