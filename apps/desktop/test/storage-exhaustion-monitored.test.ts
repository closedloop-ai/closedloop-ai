import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { serializeDbHostError } from "../src/main/database/db-host/db-host-protocol.js";
import { STORAGE_EXHAUSTION_HEALTH_SCHEMA } from "../src/main/database/storage-exhaustion-integrity.js";
import { closedloopExpectedIndexNames } from "../src/main/database/store-index-policy.js";
import { createWiredStoreIntegrityProbe } from "../src/main/database/store-integrity-wiring.js";
import type { StoreIntegrityDiagnostics } from "../src/main/telemetry/telemetry-protocol.js";
import { settleFireAndForgetDbHostError } from "../src/shared/db-host-fire-and-forget.js";
import {
  classifyStorageExhaustion,
  createStorageExhaustionTally,
  STORAGE_EXHAUSTION_REASON_KEY,
  type StorageExhaustionHealth,
  StorageExhaustionReason,
} from "../src/shared/storage-exhaustion.js";
import { captureRebuiltBootError } from "./db-host-fake-child-support.js";
import { type OpenTestPrisma, openTestPrisma } from "./prisma-test-utils.js";

const ROWS_BEYOND_CAPACITY = 5000;
const NO_FURTHER_PAGES = 1;
const PLENTY_OF_PAGES = 1_000_000;
const EMIT_TIMEOUT_MS = 10_000;

const SQLITE_FULL_IN_MESSAGE = /SQLITE_FULL/;
const LEAKED_PATH = /[/\\]Users[/\\]|[/\\]home[/\\]|file:\/\//;
const LEAKED_EMAIL = /@[A-Za-z0-9-]+\.[A-Za-z]{2,}/;
const LEAKED_STORE_FILENAME = /\.sqlite|-wal\b/;
const DROPPED_WRITE_LABEL = /pack install end stamp/;
const DROPPED_WRITE_REASON = new RegExp(StorageExhaustionReason.SqliteFull);
const UNRELATED_FAILURE = /column x does not exist/;

function fillTheDisk(opened: OpenTestPrisma): Promise<unknown> {
  return opened.prisma.write((client) =>
    client.$executeRawUnsafe(`PRAGMA max_page_count = ${NO_FURTHER_PAGES}`)
  );
}

function freeTheDisk(opened: OpenTestPrisma): Promise<unknown> {
  return opened.prisma.write((client) =>
    client.$executeRawUnsafe(`PRAGMA max_page_count = ${PLENTY_OF_PAGES}`)
  );
}

async function captureRejection(
  work: () => Promise<unknown>
): Promise<unknown> {
  try {
    await work();
    return undefined;
  } catch (error) {
    return error;
  }
}

function withBlankedMessages(value: unknown, depth = 0): unknown {
  if (value === null || typeof value !== "object" || depth > 6) {
    return value;
  }
  const source = value as Record<string, unknown>;
  const copy: Record<string, unknown> = {};
  for (const key of Object.keys(source)) {
    copy[key] = source[key];
  }
  for (const key of ["message", "originalMessage", "stack"]) {
    if (key in copy) {
      copy[key] = "";
    }
  }
  copy.message = "";
  if (source.cause !== undefined) {
    copy.cause = withBlankedMessages(source.cause, depth + 1);
  }
  const meta = source.meta;
  if (meta !== null && typeof meta === "object") {
    copy.meta = withBlankedMessages(meta, depth + 1);
  }
  const adapterError = (source as { driverAdapterError?: unknown })
    .driverAdapterError;
  if (adapterError !== undefined) {
    copy.driverAdapterError = withBlankedMessages(adapterError, depth + 1);
  }
  return copy;
}

function healthyExceptStorage(
  readStorageExhaustionHealth: () => Promise<StorageExhaustionHealth>
) {
  return {
    runStoreIntegrityCheck: () =>
      Promise.resolve({
        quickRows: [{ quick_check: "ok" }] as Record<string, unknown>[],
        indexRows: closedloopExpectedIndexNames().map((name) => ({ name })),
      }),
    runTokenParityCheck: () =>
      Promise.resolve({
        usageInput: 0,
        usageOutput: 0,
        usageCacheRead: 0,
        usageCacheWrite: 0,
        eventsInput: 0,
        eventsOutput: 0,
        eventsCacheRead: 0,
        eventsCacheWrite: 0,
        divergentSessionCount: 0,
      }),
    runInvocationTelemetryIntegrityCheck: () =>
      Promise.resolve({
        outOfRangeTokenRows: 0,
        outOfRangeCostRows: 0,
        nonSubagentUsageRows: 0,
        invalidLineRows: 0,
      }),
    runForeignKeyIntegrityCheck: () =>
      Promise.resolve({
        violationTotal: 0,
        violationTables: [],
        orphanEventAgentRows: 0,
      }),
    runInvocationSyncOutboxIntegrityCheck: () =>
      Promise.resolve({ unreadableCreatedAtRows: 0 }),
    readStorageExhaustionHealth,
  };
}

async function countSessions(
  opened: OpenTestPrisma,
  prefix: string
): Promise<number> {
  const rows = await opened.prisma.read((reader) =>
    reader.$queryRawUnsafe<{ n: number | bigint }[]>(
      "SELECT COUNT(*) AS n FROM sessions WHERE id LIKE ?1",
      `${prefix}%`
    )
  );
  return Number(rows[0]?.n ?? 0);
}

describe("ISS-6337 disk-full at the desktop store write boundary", () => {
  test("a write SUCCEEDS and tallies nothing before the disk fills (positive control)", async () => {
    const opened = await openTestPrisma();
    try {
      await opened.prisma.write((client) =>
        client.$executeRawUnsafe(
          "INSERT INTO sessions (id, status) VALUES (?1, ?2)",
          "control-1",
          "active"
        )
      );

      assert.equal(await countSessions(opened, "control-"), 1);
      assert.deepEqual(opened.prisma.readStorageExhaustionHealth(), {
        failures: 0,
        lastReason: null,
        active: false,
      });
    } finally {
      await opened.close();
    }
  });

  test("a real SQLITE_FULL on the production write path is classified, and the caller still sees the failure", async () => {
    const opened = await openTestPrisma();
    try {
      await fillTheDisk(opened);

      const rejection = await captureRejection(() =>
        opened.prisma.write(async (client) => {
          for (let i = 0; i < ROWS_BEYOND_CAPACITY; i += 1) {
            await client.$executeRawUnsafe(
              "INSERT INTO sessions (id, status) VALUES (?1, ?2)",
              `full-${i}`,
              "active"
            );
          }
        })
      );

      assert.ok(rejection instanceof Error);
      assert.match(rejection.message, SQLITE_FULL_IN_MESSAGE);
      assert.equal(
        classifyStorageExhaustion(rejection),
        StorageExhaustionReason.SqliteFull
      );
      assert.equal(
        classifyStorageExhaustion(withBlankedMessages(rejection)),
        StorageExhaustionReason.SqliteFull
      );
      assert.deepEqual(opened.prisma.readStorageExhaustionHealth(), {
        failures: 1,
        lastReason: StorageExhaustionReason.SqliteFull,
        active: true,
      });
    } finally {
      await opened.close();
    }
  });

  test("a TYPED delegate write is classified from its result code, not its wording", async () => {
    const opened = await openTestPrisma();
    try {
      await fillTheDisk(opened);

      const rejection = await captureRejection(() =>
        opened.prisma.write(async (client) => {
          for (let i = 0; i < ROWS_BEYOND_CAPACITY; i += 1) {
            await client.session.create({
              data: { id: `typed-${i}`, status: "active" },
              select: { id: true },
            });
          }
        })
      );

      assert.ok(rejection instanceof Error);
      assert.equal(
        classifyStorageExhaustion(rejection),
        StorageExhaustionReason.SqliteFull
      );
      assert.equal(
        classifyStorageExhaustion(withBlankedMessages(rejection)),
        StorageExhaustionReason.SqliteFull
      );
      assert.equal(
        opened.prisma.readStorageExhaustionHealth().lastReason,
        StorageExhaustionReason.SqliteFull
      );
    } finally {
      await opened.close();
    }
  });

  test("a transaction that hits SQLITE_FULL leaves NO partial unit behind", async () => {
    const opened = await openTestPrisma();
    try {
      await fillTheDisk(opened);

      const rejection = await captureRejection(() =>
        opened.prisma.write((client) =>
          client.$transaction(async (tx) => {
            await tx.$executeRawUnsafe(
              "INSERT INTO sessions (id, status) VALUES (?1, ?2)",
              "unit-head",
              "active"
            );
            for (let i = 0; i < ROWS_BEYOND_CAPACITY; i += 1) {
              await tx.$executeRawUnsafe(
                "INSERT INTO sessions (id, status) VALUES (?1, ?2)",
                `unit-body-${i}`,
                "active"
              );
            }
          })
        )
      );

      assert.ok(rejection instanceof Error);
      assert.equal(await countSessions(opened, "unit-"), 0);
      assert.equal(await countSessions(opened, "unit-head"), 0);
    } finally {
      await opened.close();
    }
  });

  test("freeing space lets writes resume, and the window reads clean again", async () => {
    const opened = await openTestPrisma();
    try {
      await fillTheDisk(opened);
      await captureRejection(() =>
        opened.prisma.write(async (client) => {
          for (let i = 0; i < ROWS_BEYOND_CAPACITY; i += 1) {
            await client.$executeRawUnsafe(
              "INSERT INTO sessions (id, status) VALUES (?1, ?2)",
              `recover-fill-${i}`,
              "active"
            );
          }
        })
      );
      assert.equal(
        opened.prisma.readStorageExhaustionHealth().failures,
        1,
        "the failure is tallied while the store is full"
      );

      assert.deepEqual(
        opened.prisma.readStorageExhaustionHealth(),
        {
          failures: 0,
          lastReason: StorageExhaustionReason.SqliteFull,
          active: true,
        },
        "a read must not clear the exhaustion state it merely observed"
      );

      await freeTheDisk(opened);
      await opened.prisma.write((client) =>
        client.$executeRawUnsafe(
          "INSERT INTO sessions (id, status) VALUES (?1, ?2)",
          "recovered-1",
          "active"
        )
      );

      assert.equal(await countSessions(opened, "recovered-"), 1);
      assert.deepEqual(opened.prisma.readStorageExhaustionHealth(), {
        failures: 0,
        lastReason: null,
        active: false,
      });
    } finally {
      await opened.close();
    }
  });

  test("the tally reaches the monitored store-integrity sink as a bounded, PII-free issue", async () => {
    const emitted: StoreIntegrityDiagnostics[] = [];
    const logs: string[] = [];
    let resolveFirstEmit: ((value: StoreIntegrityDiagnostics) => void) | null =
      null;
    const probe = createWiredStoreIntegrityProbe({
      agentDatabase: healthyExceptStorage(() =>
        Promise.resolve({
          failures: 3,
          lastReason: StorageExhaustionReason.SqliteFull,
          active: true,
        })
      ),
      emit: (diagnostics) => {
        emitted.push(diagnostics);
        const resolve = resolveFirstEmit;
        resolveFirstEmit = null;
        resolve?.(diagnostics);
      },
      getIngestProgress: () => ({
        preparing: false,
        total: 0,
        processed: 0,
      }),
      initialDelayMs: 0,
      log: (line) => logs.push(line),
    });

    const firstEmit = new Promise<StoreIntegrityDiagnostics>(
      (resolve, reject) => {
        resolveFirstEmit = resolve;
        const bound = setTimeout(
          () => reject(new Error("the probe never published to its emit sink")),
          EMIT_TIMEOUT_MS
        );
        bound.unref?.();
      }
    );
    probe.start();
    let diagnostics: StoreIntegrityDiagnostics;
    try {
      diagnostics = await firstEmit;
    } finally {
      probe.stop();
    }
    assert.equal(emitted.length, 1, "the probe must publish to its sink");
    assert.deepEqual(logs, [], "no optional check may have been dropped");

    assert.equal(diagnostics.healthy, false);
    assert.equal(diagnostics.issueCount, 1);
    assert.equal(diagnostics.truncated, false);
    const issue = diagnostics.issues.find(
      (candidate) => candidate.check === "storage_exhaustion"
    );
    assert.ok(issue, "the disk-full window must surface as its own issue");
    assert.equal(issue.category, "storage_exhausted");
    assert.equal(issue.object, StorageExhaustionReason.SqliteFull);

    const wire = JSON.stringify(diagnostics);
    assert.doesNotMatch(wire, LEAKED_PATH);
    assert.doesNotMatch(wire, LEAKED_EMAIL);
    assert.doesNotMatch(wire, LEAKED_STORE_FILENAME);
  });

  test("the signal still publishes while the FIRST-LAUNCH IMPORT is running", async () => {
    const emitted: StoreIntegrityDiagnostics[] = [];
    let resolveFirstEmit: ((value: StoreIntegrityDiagnostics) => void) | null =
      null;
    const probe = createWiredStoreIntegrityProbe({
      agentDatabase: healthyExceptStorage(() =>
        Promise.resolve({
          failures: 2,
          lastReason: StorageExhaustionReason.Enospc,
          active: true,
        })
      ),
      emit: (diagnostics) => {
        emitted.push(diagnostics);
        const resolve = resolveFirstEmit;
        resolveFirstEmit = null;
        resolve?.(diagnostics);
      },
      getIngestProgress: () => ({
        preparing: false,
        total: 500,
        processed: 12,
      }),
      initialDelayMs: 0,
      log: () => {},
    });

    const firstEmit = new Promise<StoreIntegrityDiagnostics>(
      (resolve, reject) => {
        resolveFirstEmit = resolve;
        const bound = setTimeout(
          () =>
            reject(
              new Error(
                "the disk-full signal never published during boot import"
              )
            ),
          EMIT_TIMEOUT_MS
        );
        bound.unref?.();
      }
    );
    probe.start();
    let diagnostics: StoreIntegrityDiagnostics;
    try {
      diagnostics = await firstEmit;
    } finally {
      probe.stop();
    }

    assert.deepEqual(
      diagnostics.checksRun,
      ["storage_exhaustion"],
      "only the import-safe check may run while the backfill holds the store"
    );
    assert.equal(diagnostics.issueCount, 1);
    assert.equal(diagnostics.issues[0]?.object, StorageExhaustionReason.Enospc);
  });

  test("a CLEAN boot-import tick publishes nothing, so it cannot fake a recovery", async () => {
    const emitted: StoreIntegrityDiagnostics[] = [];
    let resolveSettled: (() => void) | null = null;
    const probe = createWiredStoreIntegrityProbe({
      agentDatabase: healthyExceptStorage(() =>
        Promise.resolve({ failures: 0, lastReason: null, active: false })
      ),
      emit: (diagnostics) => emitted.push(diagnostics),
      getIngestProgress: () => ({
        preparing: true,
        total: 0,
        processed: 0,
      }),
      initialDelayMs: 0,
      onTickSettled: () => {
        const resolve = resolveSettled;
        resolveSettled = null;
        resolve?.();
      },
      log: () => {},
    });

    const settled = new Promise<void>((resolve, reject) => {
      resolveSettled = resolve;
      const bound = setTimeout(
        () => reject(new Error("the boot-import tick never settled")),
        EMIT_TIMEOUT_MS
      );
      bound.unref?.();
    });
    probe.start();
    try {
      await settled;
    } finally {
      probe.stop();
    }

    assert.deepEqual(
      emitted,
      [],
      "a clean partial run must leave the cadence exactly where the last full run left it"
    );
  });
});

describe("ISS-6337 the reason is BOUNDED", () => {
  test("message text is NEVER evidence, however exactly it names the condition", () => {
    for (const message of [
      "Raw query failed: database or disk is full",
      "SQLITE_FULL: database or disk is full",
      "ENOSPC: no space left on device, write",
      "sqlite_full: database or disk is full",
    ]) {
      assert.equal(
        classifyStorageExhaustion({ name: "Error", message }),
        null,
        `message text must not produce a verdict: ${message}`
      );
    }
  });

  test("an unrecognized or absurd error code is NEVER passed through as a reason", () => {
    for (const error of [
      new Error("boom"),
      { code: "SQLITE_WEIRDNESS_9999", message: "unrecognized failure" },
      { code: "SQLITE_CONSTRAINT", rawCode: 19, message: "UNIQUE failed" },
      { code: 13, rawCode: "thirteen", message: "wrong types entirely" },
      { rawCode: 999_999_999, message: "nonsense code" },
      { message: "/Users/alice/agent-dashboard.sqlite is unhappy" },
      null,
      undefined,
      "a bare string",
      42,
    ]) {
      assert.equal(
        classifyStorageExhaustion(error),
        null,
        `must not classify ${JSON.stringify(error)} as exhaustion`
      );
    }
  });

  test("each input maps to its OWN reason, so swapping two returns goes red", () => {
    const cases: [unknown, StorageExhaustionReason | null][] = [
      [
        {
          code: "SQLITE_FULL",
          rawCode: 13,
          message: "database or disk is full",
        },
        StorageExhaustionReason.SqliteFull,
      ],
      [{ rawCode: 13 + 256 }, StorageExhaustionReason.SqliteFull],
      [{ extendedCode: 13 }, StorageExhaustionReason.SqliteFull],
      [{ errcode: 13 }, StorageExhaustionReason.SqliteFull],
      [
        {
          code: "ENOSPC",
          syscall: "write",
          message: "no space left on device",
        },
        StorageExhaustionReason.Enospc,
      ],
      [
        new Error("outer", { cause: { code: "ENOSPC", message: "inner" } }),
        StorageExhaustionReason.Enospc,
      ],
      [
        { extendedCode: 13, message: "ENOSPC: no space left on device" },
        StorageExhaustionReason.SqliteFull,
      ],
      [
        { [STORAGE_EXHAUSTION_REASON_KEY]: StorageExhaustionReason.Enospc },
        StorageExhaustionReason.Enospc,
      ],
      [{ [STORAGE_EXHAUSTION_REASON_KEY]: "someday_reason" }, null],
    ];
    for (const [error, expected] of cases) {
      assert.equal(
        classifyStorageExhaustion(error),
        expected,
        `wrong reason for ${JSON.stringify(error)}`
      );
    }
  });

  test("a hostile error object cannot make the tally throw on the write path", () => {
    const hostile = {
      get code(): string {
        throw new Error("getter exploded");
      },
      get message(): string {
        throw new Error("getter exploded");
      },
    };
    const tally = createStorageExhaustionTally();

    assert.doesNotThrow(() => tally.record(hostile));
    assert.deepEqual(tally.read(), {
      failures: 0,
      lastReason: null,
      active: false,
    });
  });

  test("only a SUCCESSFUL write clears the latch — reading it twice does not", () => {
    const tally = createStorageExhaustionTally();
    tally.record({ code: "ENOSPC", message: "no space left on device" });

    assert.deepEqual(tally.read(), {
      failures: 1,
      lastReason: StorageExhaustionReason.Enospc,
      active: true,
    });
    assert.deepEqual(
      tally.read(),
      { failures: 0, lastReason: StorageExhaustionReason.Enospc, active: true },
      "a read must not be mistaken for a recovery"
    );

    tally.recordSuccess();
    assert.deepEqual(
      tally.read(),
      { failures: 0, lastReason: null, active: false },
      "a write that succeeded is what proves the store writable again"
    );
  });

  test("a version-skewed reason folds to the generic one instead of dropping the count", () => {
    const parsed = STORAGE_EXHAUSTION_HEALTH_SCHEMA.parse({
      failures: 4,
      lastReason: "sqlite_full_but_worse",
      active: true,
    });

    assert.deepEqual(parsed, {
      failures: 4,
      lastReason: StorageExhaustionReason.Unattributed,
      active: true,
    });
  });

  test("an older host that predates the latch still parses, and is not read as full", () => {
    assert.deepEqual(
      STORAGE_EXHAUSTION_HEALTH_SCHEMA.parse({
        failures: 0,
        lastReason: null,
      }),
      { failures: 0, lastReason: null, active: false }
    );
  });

  test("a hostile error rethrows ITSELF from the guard, not the getter's TypeError", () => {
    const hostile = new Error("the real failure");
    Object.defineProperty(hostile, "code", {
      get() {
        throw new TypeError("getter exploded");
      },
    });

    assert.throws(
      () =>
        settleFireAndForgetDbHostError(hostile, {
          label: "hostile write",
          log: () => {},
        }),
      (thrown: unknown) => thrown === hostile
    );
  });

  test("quoted child output survives the REAL db-host round trip without becoming a verdict", async () => {
    for (const quoted of [
      "stderr_tail=ENOSPC: System limit for number of file watchers reached",
      "stdout_tail=fatal: disk is full, aborting install",
      "stdout_tail=warning: no space left on device (in the container)",
    ]) {
      const original = new Error(
        `Invalid \`prisma.packInstallRun.updateMany()\` invocation: ${quoted}`
      );
      const rebuilt = await captureRebuiltBootError(
        serializeDbHostError(original)
      );

      assert.equal(
        classifyStorageExhaustion(rebuilt),
        null,
        `quoted child output must not become a verdict: ${quoted}`
      );
      assert.throws(
        () =>
          settleFireAndForgetDbHostError(rebuilt, {
            label: "pack install end stamp",
            log: () => {},
          }),
        (thrown: unknown) => thrown === rebuilt
      );
    }
  });

  test("a REAL SQLITE_FULL keeps its verdict across the same round trip", async () => {
    const driverError = new Error("write failed", {
      cause: { kind: "sqlite", extendedCode: 13 },
    });
    const serialized = serializeDbHostError(driverError);
    assert.equal(
      serialized.storageExhaustionReason,
      StorageExhaustionReason.SqliteFull,
      "the child must classify at serialization, while the code still exists"
    );
    const rebuilt = await captureRebuiltBootError(serialized);

    assert.equal(
      (rebuilt as { cause?: unknown }).cause,
      undefined,
      "the clone must have flattened the driver cause away"
    );
    assert.equal(
      classifyStorageExhaustion(rebuilt),
      StorageExhaustionReason.SqliteFull
    );
  });

  test("a self-referential cause chain terminates instead of hanging", () => {
    const looped: { message: string; cause?: unknown } = {
      message: "not a disk problem",
    };
    looped.cause = looped;

    assert.equal(classifyStorageExhaustion(looped), null);
  });
});

describe("ISS-6337 a full disk degrades the app instead of ending it", () => {
  test("a best-effort write is DROPPED with a bounded log line, not rethrown into the crash path", async () => {
    const logged: string[] = [];

    const rebuilt = await captureRebuiltBootError(
      serializeDbHostError(
        new Error("Raw query failed", {
          cause: { kind: "sqlite", extendedCode: 13 },
        })
      )
    );

    settleFireAndForgetDbHostError(rebuilt, {
      label: "pack install end stamp",
      log: (line) => logged.push(line),
    });

    assert.equal(logged.length, 1);
    assert.match(logged[0], DROPPED_WRITE_LABEL);
    assert.match(logged[0], DROPPED_WRITE_REASON);
    assert.doesNotMatch(logged[0], LEAKED_PATH);
  });

  test("an unrelated failure is still rethrown, so real bugs stay as loud as before", () => {
    assert.throws(
      () =>
        settleFireAndForgetDbHostError(new Error("column x does not exist"), {
          label: "unrelated write",
          log: () => {},
        }),
      UNRELATED_FAILURE
    );
  });
});
