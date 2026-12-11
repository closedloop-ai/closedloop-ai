import { Result } from "@repo/api/src/types/result";
import { withDb } from "@repo/database";
import { ReconciliationFailureKind } from "@repo/lib/allocation/allocation-contract";
import { emitTelemetryMetric } from "@repo/observability/telemetry/metrics";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/observability/telemetry/metrics", () => ({
  emitTelemetryMetric: vi.fn(),
}));

const allocateSessionUsage = vi.hoisted(() => vi.fn());
vi.mock("./session-allocation-service", () => ({
  allocateSessionUsage,
}));

const {
  persistSessionAllocationProjection,
  AllocationProjectionSkip,
  ALLOCATION_CLOCK_LOCK_TIMEOUT_MS,
  ALLOCATION_PROJECTION_FAILED_METRIC,
} = await import("./session-allocation-projection");
const { SessionAllocationRecomputeErrorCode } = await import(
  "./session-allocation-recompute-queue"
);
const {
  SessionAllocationBudgetExhaustedError,
  SessionAllocationStatementTimeoutError,
  SessionAllocationTimeoutPhase,
} = await import("./session-allocation-sql");

const ORGANIZATION = "aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa";
const OTHER_ORGANIZATION = "bbbbbbbb-bbbb-7bbb-8bbb-bbbbbbbbbbbb";
const SESSION = "cccccccc-cccc-7ccc-8ccc-cccccccccccc";
const RECIPIENT = "dddddddd-dddd-7ddd-8ddd-dddddddddddd";
const AS_OF = new Date("2026-10-26T12:00:00.000Z");
const EVENT_AT = Date.UTC(2026, 9, 20, 9, 30);
const EVENT_DAY = Date.UTC(2026, 9, 20);

const globalForPrisma = globalThis as unknown as {
  prisma: unknown;
  pool: unknown;
  signer: unknown;
};

type RawCall = { sql: string; values: unknown[] };
let previousPrisma: unknown;
let rawCalls: RawCall[];
let deleteCalls: unknown[];
let createCalls: unknown[];
let execCalls: RawCall[];
let rawResult: { asOf: Date }[];
let clockResult: Date;
let order: string[];
let cancelQueryContaining: string | undefined;
let lockUnavailableQueryContaining: string | undefined;

beforeEach(() => {
  previousPrisma = globalForPrisma.prisma;
  rawCalls = [];
  deleteCalls = [];
  createCalls = [];
  execCalls = [];
  rawResult = [{ asOf: AS_OF }];
  clockResult = AS_OF;
  order = [];
  cancelQueryContaining = undefined;
  lockUnavailableQueryContaining = undefined;
  const client = {
    $queryRaw: (statement: { strings?: string[]; values?: unknown[] }) => {
      const text = (statement.strings ?? []).join("?");
      if (
        cancelQueryContaining !== undefined &&
        text.includes(cancelQueryContaining)
      ) {
        return Promise.reject(queryCanceled());
      }
      if (
        lockUnavailableQueryContaining !== undefined &&
        text.includes(lockUnavailableQueryContaining)
      ) {
        return Promise.reject(lockNotAvailable());
      }
      if (text.includes("FOR SHARE")) {
        order.push("lock");
        return Promise.resolve([]);
      }
      if (text.startsWith("SELECT clock_timestamp()")) {
        order.push("clock");
        return Promise.resolve([{ now: clockResult }]);
      }
      order.push("upsert");
      rawCalls.push({
        sql: (statement.strings ?? []).join("?"),
        values: statement.values ?? [],
      });
      return Promise.resolve(rawResult);
    },
    $executeRaw: (statement: {
      strings?: string[];
      values?: unknown[];
      sql?: string;
    }) => {
      execCalls.push({
        sql: statement.sql ?? (statement.strings ?? []).join("?"),
        values: statement.values ?? [],
      });
      return Promise.resolve(0);
    },
    agentSessionAllocationShare: {
      deleteMany: (args: unknown) => {
        deleteCalls.push(args);
        return Promise.resolve({ count: 0 });
      },
      createMany: (args: unknown) => {
        createCalls.push(args);
        return Promise.resolve({ count: 0 });
      },
    },
  };
  globalForPrisma.prisma = {
    ...client,
    $transaction: (fn: (tx: unknown) => Promise<unknown>) => fn(client),
  };
  allocateSessionUsage.mockImplementation(() => {
    order.push("kernel");
    return Promise.resolve(reconciledAllocation());
  });
});

afterEach(() => {
  globalForPrisma.prisma = previousPrisma;
  vi.restoreAllMocks();
});

function reconciledAllocation() {
  return Result.ok({
    allocation: {
      totalTokens: 100,
      unattributedTokens: 0,
      buckets: [
        {
          priceKey: "model-a",
          category: "input",
          totalTokens: 100,
          unattributedTokens: 0,
          shares: [
            {
              recipientKey: RECIPIENT,
              provenTokens: 100,
              estimatedTokens: 0,
            },
          ],
        },
      ],
      recipients: [
        { recipientKey: RECIPIENT, provenTokens: 100, estimatedTokens: 0 },
      ],
    },
    priced: {
      totalMicros: 300,
      unattributedMicros: 0,
      buckets: [
        {
          priceKey: "model-a",
          category: "input",
          unattributedMicros: 0,
          shares: [
            {
              recipientKey: RECIPIENT,
              provenMicros: 300,
              estimatedMicros: 0,
            },
          ],
        },
      ],
      recipients: [
        { recipientKey: RECIPIENT, provenMicros: 300, estimatedMicros: 0 },
      ],
    },
    unitCount: 1,
    sourceEventWindow: {
      earliest: new Date(EVENT_AT),
      latest: new Date(EVENT_AT),
    },
    dayShares: [
      {
        recipientKey: RECIPIENT,
        bucketStart: new Date(EVENT_DAY),
        provenTokens: 100,
        estimatedTokens: 0,
        provenCostMicros: 300,
        estimatedCostMicros: 0,
      },
    ],
    evidenceVersion: 3,
    coverage: {
      unpricedTokens: 0,
      allocatedCostMicros: 300,
      sessionCostGapMicros: 42,
    },
  });
}

function unpricedAllocation() {
  const reconciled = reconciledAllocation();
  if (!reconciled.ok) {
    throw new Error("fixture is not ok");
  }
  return Result.ok({
    ...reconciled.value,
    priced: null,
    dayShares: reconciled.value.dayShares.map((share) => ({
      ...share,
      provenCostMicros: null,
      estimatedCostMicros: null,
    })),
    coverage: {
      ...reconciled.value.coverage,
      unpricedTokens: 100,
      allocatedCostMicros: null,
      sessionCostGapMicros: null,
    },
  });
}

const ALLOCATED_COST_MICROS_BIND = 4;
const UNATTRIBUTED_COST_MICROS_BIND = 5;

function persist(overrides: { implementationPending?: boolean } = {}) {
  return persistSessionAllocationProjection({
    organizationId: ORGANIZATION,
    agentSessionId: SESSION,
    implementationPending: overrides.implementationPending ?? false,
  });
}

describe("persistSessionAllocationProjection", () => {
  it("stores nothing at all when the allocation does not reconcile (AC-3)", async () => {
    allocateSessionUsage.mockResolvedValue(
      Result.err({ kind: ReconciliationFailureKind.DuplicateSource })
    );

    const outcome = await persist();

    // The kind rides along so the drain can park the session under the right
    // code (ISS-14393): `ambiguous_source` has its own, everything else is
    // `not_reconciled`.
    expect(outcome).toEqual({
      stored: false,
      skip: AllocationProjectionSkip.NotReconciled,
      reconciliationFailureKind: ReconciliationFailureKind.DuplicateSource,
    });
    expect(rawCalls).toHaveLength(0);
    expect(deleteCalls).toHaveLength(0);
    expect(createCalls).toHaveLength(0);
  });

  it("writes the session row and its shares when it reconciles", async () => {
    const outcome = await persist();

    expect(outcome).toEqual({ stored: true, shareRows: 1, recipientCount: 1 });
    expect(rawCalls).toHaveLength(1);
    expect(rawCalls[0]?.sql).toContain("INSERT INTO agent_session_allocations");
    expect(createCalls).toHaveLength(1);
  });

  it("scopes both statements to the organization (AC-6)", async () => {
    await persist();

    expect(rawCalls[0]?.values).toContain(ORGANIZATION);
    expect(rawCalls[0]?.values).not.toContain(OTHER_ORGANIZATION);
    expect(deleteCalls[0]).toEqual({
      where: { organizationId: ORGANIZATION, sessionArtifactId: SESSION },
    });
    const created = createCalls[0] as {
      data: { organizationId: string; recipientArtifactId: string }[];
    };
    expect(created.data[0]?.organizationId).toBe(ORGANIZATION);
    expect(created.data[0]?.recipientArtifactId).toBe(RECIPIENT);
  });

  it("asks the kernel for the whole session, with no range or filter (AC-5)", async () => {
    await persist();

    expect(allocateSessionUsage).toHaveBeenCalledWith(
      {
        organizationId: ORGANIZATION,
        agentSessionId: SESSION,
      },
      undefined
    );
  });

  it("leaves the stored shares alone when a newer pass already won (AC-2)", async () => {
    rawResult = [];

    const outcome = await persist();

    expect(outcome).toEqual({
      stored: false,
      skip: AllocationProjectionSkip.Superseded,
    });
    expect(deleteCalls).toHaveLength(0);
    expect(createCalls).toHaveLength(0);
  });

  it("replaces a session's shares rather than adding to them", async () => {
    await persist();

    expect(deleteCalls).toHaveLength(1);
    expect(createCalls).toHaveLength(1);
  });

  it("writes the row and replaces the shares in one transaction of its own", async () => {
    const perTransaction: string[][] = [];
    const client = globalForPrisma.prisma as {
      $transaction: (fn: (tx: unknown) => Promise<unknown>) => Promise<unknown>;
    };
    const inner = client.$transaction;
    client.$transaction = async (fn) => {
      const start = order.length;
      const result = await inner(fn);
      perTransaction.push(order.slice(start));
      return result;
    };

    await persist();

    expect(perTransaction).toEqual([["lock", "clock"], ["upsert"]]);
  });

  it("reads outside any transaction, so a slow kernel holds none open", async () => {
    let insideTransaction: boolean | undefined;
    allocateSessionUsage.mockImplementation(() => {
      insideTransaction = withDb.inTransaction();
      return Promise.resolve(reconciledAllocation());
    });

    await persist();

    expect(insideTransaction).toBe(false);
  });

  it("carries the freshness guard in the statement itself", async () => {
    await persist();

    expect(rawCalls[0]?.sql).toContain(
      "ON CONFLICT (organization_id, session_artifact_id)"
    );
    expect(rawCalls[0]?.sql).not.toContain(
      "organization_id = EXCLUDED.organization_id,"
    );
    expect(rawCalls[0]?.sql).toContain(
      "agent_session_allocations.organization_id = EXCLUDED.organization_id"
    );
    expect(rawCalls[0]?.sql).toContain(
      "agent_session_allocations.as_of <= EXCLUDED.as_of"
    );
  });

  it("stamps the row with the clock read before the kernel, not at write time", async () => {
    const readAt = new Date("2026-10-26T12:00:07.000Z");
    clockResult = readAt;
    rawResult = [{ asOf: new Date("2026-10-26T12:09:00.000Z") }];

    await persist();

    expect(order).toEqual(["lock", "clock", "kernel", "upsert"]);
    expect(rawCalls[0]?.values).toContainEqual(readAt);
    const created = createCalls[0] as { data: { asOf: Date }[] };
    expect(created.data[0]?.asOf).toEqual(readAt);
  });

  it("stores an unpriced session's cost as null, never zero", async () => {
    allocateSessionUsage.mockResolvedValue(unpricedAllocation());

    await persist();

    const created = createCalls[0] as {
      data: {
        provenCostMicros: bigint | null;
        estimatedCostMicros: bigint | null;
        provenTokens: bigint;
      }[];
    };
    expect(created.data[0]?.provenCostMicros).toBeNull();
    expect(created.data[0]?.estimatedCostMicros).toBeNull();
    expect(created.data[0]?.provenTokens).toBe(100n);

    expect(rawCalls[0]?.values[0]).toBe(SESSION);
    expect(rawCalls[0]?.values[1]).toBe(ORGANIZATION);
    expect(rawCalls[0]?.values[ALLOCATED_COST_MICROS_BIND]).toBeNull();
    expect(rawCalls[0]?.values[UNATTRIBUTED_COST_MICROS_BIND]).toBeNull();
  });

  it("withholds the whole row while implementation evidence is pending (B2)", async () => {
    const outcome = await persist({ implementationPending: true });

    expect(outcome).toEqual({
      stored: false,
      skip: AllocationProjectionSkip.ImplementationPending,
    });
    expect(allocateSessionUsage).not.toHaveBeenCalled();
    expect(rawCalls).toHaveLength(0);
    expect(createCalls).toHaveLength(0);
    expect(
      execCalls.some((call) =>
        call.sql.includes("DELETE FROM agent_session_allocations")
      )
    ).toBe(true);
  });

  it("discards a stale projection when the allocation stops reconciling", async () => {
    allocateSessionUsage.mockResolvedValue(
      Result.err({ kind: ReconciliationFailureKind.DuplicateSource })
    );

    await persist();

    const discard = execCalls.find((call) =>
      call.sql.includes("DELETE FROM agent_session_allocations")
    );
    expect(discard).toBeDefined();
    expect(discard?.values).toContain(ORGANIZATION);
    expect(discard?.values).toContain(SESSION);
  });

  it("discards only a row no newer than the clock this pass read (ISS-13561)", async () => {
    const readAt = new Date("2026-10-26T12:00:07.000Z");
    clockResult = readAt;
    allocateSessionUsage.mockResolvedValue(
      Result.err({ kind: ReconciliationFailureKind.DuplicateSource })
    );

    await persist();

    const discard = execCalls.find((call) =>
      call.sql.includes("DELETE FROM agent_session_allocations")
    );
    expect(discard?.sql).toContain("as_of <=");
    expect(discard?.values).toContainEqual(readAt);
  });

  it("guards the pending-evidence discard by the same clock (ISS-13561)", async () => {
    const readAt = new Date("2026-10-26T12:00:09.000Z");
    clockResult = readAt;

    await persist({ implementationPending: true });

    const discard = execCalls.find((call) =>
      call.sql.includes("DELETE FROM agent_session_allocations")
    );
    expect(discard?.sql).toContain("as_of <=");
    expect(discard?.values).toContainEqual(readAt);
  });

  it("reports a fault and returns instead of throwing", async () => {
    allocateSessionUsage.mockRejectedValue(
      new RangeError("Invalid time value")
    );

    const outcome = await persist();

    expect(outcome).toEqual({
      stored: false,
      skip: AllocationProjectionSkip.Failed,
    });
    expect(emitTelemetryMetric).toHaveBeenCalledWith(
      expect.objectContaining({
        metric: ALLOCATION_PROJECTION_FAILED_METRIC,
        organizationId: ORGANIZATION,
        agentSessionId: SESSION,
        level: "warn",
        status: "warn",
      })
    );
    expect(writeExecCalls()).toHaveLength(0);
  });

  it.each([
    {
      cause: "Postgres cancelling the statement at its timeout",
      error: new SessionAllocationStatementTimeoutError("statement cancelled"),
      timeoutPhase: SessionAllocationTimeoutPhase.Statement,
    },
    {
      cause: "the deadline passing before the statement could start",
      error: new SessionAllocationBudgetExhaustedError("deadline passed"),
      timeoutPhase: SessionAllocationTimeoutPhase.BeforeStatement,
    },
  ])(
    "reports $cause as timed out, naming its phase, and keeps the stored allocation",
    async ({ error, timeoutPhase }) => {
      allocateSessionUsage.mockRejectedValue(error);

      const outcome = await persist();

      expect(outcome).toEqual({
        stored: false,
        skip: AllocationProjectionSkip.Failed,
        timedOut: true,
        timeoutPhase,
      });
      expect(emitTelemetryMetric).toHaveBeenCalledWith(
        expect.objectContaining({
          metric: ALLOCATION_PROJECTION_FAILED_METRIC,
          organizationId: ORGANIZATION,
          agentSessionId: SESSION,
          reason: SessionAllocationRecomputeErrorCode.StatementTimeout,
          timeoutPhase,
          level: "warn",
          status: "warn",
        })
      );
      expect(writeExecCalls()).toHaveLength(0);
      expect(rawCalls).toHaveLength(0);
      expect(deleteCalls).toHaveLength(0);
    }
  );

  it.each([
    {
      source: "the clock read",
      arrange: () => {
        cancelQueryContaining = "clock_timestamp()";
      },
    },
    {
      source: "the kernel's input reads",
      arrange: () => {
        allocateSessionUsage.mockRejectedValue(queryCanceled());
      },
    },
    {
      source: "the write transaction",
      arrange: () => {
        cancelQueryContaining = "INSERT INTO agent_session_allocations";
      },
    },
  ])(
    "does not report a 57014 from $source as timed out",
    async ({ arrange }) => {
      arrange();

      const outcome = await persist();

      expect(outcome).toEqual({
        stored: false,
        skip: AllocationProjectionSkip.Failed,
      });
    }
  );

  it("waits for the clock read's lock only as long as its own bound", async () => {
    await persist();

    expect(execCalls[0]).toEqual(
      expect.objectContaining({
        sql: expect.stringContaining("SET LOCAL lock_timeout"),
      })
    );
    expect(execCalls[0]?.sql).toContain(
      String(ALLOCATION_CLOCK_LOCK_TIMEOUT_MS)
    );
  });

  it("reports a lost clock lock as clockLocked, writing nothing", async () => {
    lockUnavailableQueryContaining = "FOR SHARE";

    const outcome = await persist();

    expect(outcome).toEqual({
      stored: false,
      skip: AllocationProjectionSkip.Failed,
      clockLocked: true,
    });
    expect(allocateSessionUsage).not.toHaveBeenCalled();
    expect(writeExecCalls()).toHaveLength(0);
    expect(rawCalls).toHaveLength(0);
    expect(emitTelemetryMetric).toHaveBeenCalledWith(
      expect.objectContaining({
        metric: ALLOCATION_PROJECTION_FAILED_METRIC,
        reason: SessionAllocationRecomputeErrorCode.ClockLockTimeout,
      })
    );
  });

  it("does not report a 55P03 from the write as a lost clock lock", async () => {
    lockUnavailableQueryContaining = "INSERT INTO agent_session_allocations";

    const outcome = await persist();

    expect(outcome).toEqual({
      stored: false,
      skip: AllocationProjectionSkip.Failed,
    });
  });

  it("does not report another fault as timed out", async () => {
    allocateSessionUsage.mockRejectedValue(
      Object.assign(new Error("raw query failed"), {
        code: "P2010",
        meta: { driverAdapterError: { cause: { originalCode: "53200" } } },
      })
    );

    const outcome = await persist();

    expect(outcome).toEqual({
      stored: false,
      skip: AllocationProjectionSkip.Failed,
    });
  });

  it.each([
    {
      shape: "a Prisma code and the adapter's SQLSTATE",
      error: prismaKnownRequestError({
        code: "P2010",
        meta: { driverAdapterError: { cause: { originalCode: "23505" } } },
      }),
      reason: "PrismaClientKnownRequestError:P2010:23505",
    },
    {
      shape: "a model query's Prisma code and the adapter's SQLSTATE",
      error: prismaKnownRequestError({
        code: "P2002",
        meta: { driverAdapterError: { cause: { originalCode: "23505" } } },
      }),
      reason: "PrismaClientKnownRequestError:P2002:23505",
    },
    {
      shape: "a Prisma code alone",
      error: prismaKnownRequestError({ code: "P2028" }),
      reason: "PrismaClientKnownRequestError:P2028",
    },
    {
      shape: "a bare SQLSTATE on code, reported once",
      error: prismaKnownRequestError({ code: "40P01" }),
      reason: "PrismaClientKnownRequestError:40P01",
    },
    {
      shape: "no code at all",
      error: new RangeError("Invalid time value"),
      reason: "RangeError",
    },
  ])(
    "names the fault's codes in the reason when it carries $shape",
    async ({ error, reason }) => {
      allocateSessionUsage.mockRejectedValue(error);

      await persist();

      expect(emitTelemetryMetric).toHaveBeenCalledWith(
        expect.objectContaining({
          metric: ALLOCATION_PROJECTION_FAILED_METRIC,
          reason,
        })
      );
    }
  );

  it("passes the statement deadline to the kernel", async () => {
    const statementDeadline = Date.UTC(2026, 10, 11, 16, 0);

    await persistSessionAllocationProjection({
      organizationId: ORGANIZATION,
      agentSessionId: SESSION,
      implementationPending: false,
      statementDeadline,
    });

    expect(allocateSessionUsage).toHaveBeenCalledWith(
      { organizationId: ORGANIZATION, agentSessionId: SESSION },
      statementDeadline
    );
  });

  it("reports a transaction that fails to commit as a fault", async () => {
    const client = globalForPrisma.prisma as {
      $transaction: (fn: (tx: unknown) => Promise<unknown>) => Promise<unknown>;
    };
    const inner = client.$transaction;
    client.$transaction = async (fn) => {
      await inner(fn);
      throw new Error("tx budget exceeded");
    };

    const outcome = await persist();

    expect(outcome).toEqual({
      stored: false,
      skip: AllocationProjectionSkip.Failed,
    });
    expect(emitTelemetryMetric).toHaveBeenCalledWith(
      expect.objectContaining({ metric: ALLOCATION_PROJECTION_FAILED_METRIC })
    );
  });

  it("stores the values the service actually computed, not defaults", async () => {
    await persist();

    const values = rawCalls[0]?.values ?? [];
    expect(values).toContain(3);
    expect(values.some((value) => value instanceof Date)).toBe(true);
    const created = createCalls[0] as { data: { bucketStart: Date }[] };
    expect(created.data[0]?.bucketStart).toBeInstanceOf(Date);
  });

  it("stores the session cost gap without putting it on any share row", async () => {
    await persist();

    expect(rawCalls[0]?.values).toContain(42);
    const created = createCalls[0] as { data: Record<string, unknown>[] };
    expect(Object.keys(created.data[0] ?? {})).not.toContain(
      "sessionCostGapMicros"
    );
  });
});

function writeExecCalls(): RawCall[] {
  return execCalls.filter(
    (call) => !call.sql.includes("SET LOCAL lock_timeout")
  );
}

function lockNotAvailable(): Error {
  return Object.assign(new Error("raw query failed"), {
    code: "P2010",
    meta: { driverAdapterError: { cause: { originalCode: "55P03" } } },
  });
}

function queryCanceled(): Error {
  return Object.assign(new Error("raw query failed"), {
    code: "P2010",
    meta: { driverAdapterError: { cause: { originalCode: "57014" } } },
  });
}

function prismaKnownRequestError(fields: {
  code: string;
  meta?: { driverAdapterError: { cause: { originalCode: string } } };
}): Error {
  const error = Object.assign(new Error("query failed"), fields);
  error.name = "PrismaClientKnownRequestError";
  return error;
}
