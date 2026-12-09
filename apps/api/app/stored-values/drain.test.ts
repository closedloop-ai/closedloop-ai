import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drainStoredValues } from "./drain";
import {
  runStoredValueBatch,
  STORED_VALUE_BATCH_STATEMENT_TIMEOUT_MS,
  STORED_VALUE_BATCH_TRANSACTION_TIMEOUT_MS,
  StoredValueBatchOutcome,
  type StoredValueBatchRequest,
} from "./drain-batch";
import {
  bisectStoredValueTargets,
  classifyStoredValueFailure,
  recordStoredValueFailure,
  StoredValueFailureClass,
  storedValueBackoffMs,
} from "./drain-failure";
import {
  logDatabaseUnavailable,
  logResolveFailed,
  logSchemaNotApplied,
} from "./drain-log";
import {
  peekStoredValueMarkId,
  resolveStoredValueMarks,
  type StoredValueMarkScope,
} from "./drain-resolve";
import { STORED_VALUES } from "./registry";

const { mockWithDb } = vi.hoisted(() => ({
  mockWithDb: Object.assign(vi.fn(), { tx: vi.fn() }),
}));

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/database")>()),
  withDb: mockWithDb,
}));
vi.mock("./drain-resolve", () => ({
  peekStoredValueMarkId: vi.fn(),
  resolveStoredValueMarks: vi.fn(),
  STORED_VALUE_RESOLVE_LIMIT: 1000,
}));
vi.mock("./drain-batch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./drain-batch")>()),
  runStoredValueBatch: vi.fn(),
}));
vi.mock("./drain-log", () => ({
  logDatabaseUnavailable: vi.fn(),
  logResolveFailed: vi.fn(),
  logSchemaNotApplied: vi.fn(),
  logTargetParked: vi.fn(),
}));
vi.mock("./drain-failure", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./drain-failure")>()),
  recordStoredValueFailure: vi.fn(),
}));

function driverError(sqlState: string): Error {
  return Object.assign(new Error("query failed"), {
    code: "P2010",
    meta: { driverAdapterError: { cause: { originalCode: sqlState } } },
  });
}

const STATEMENT_TIMEOUT_REGEX = /statement_timeout = '(\d+)ms'/;
const SLOW_RESOLUTION_MS = 6000;

async function resolveSlowlyWithRealResolver(): Promise<
  { statementMs: number; transactionMs: number }[]
> {
  const actual =
    await vi.importActual<typeof import("./drain-resolve")>("./drain-resolve");
  vi.mocked(resolveStoredValueMarks).mockImplementation(
    actual.resolveStoredValueMarks
  );
  const timeouts: { statementMs: number; transactionMs: number }[] = [];
  mockWithDb.tx.mockReset();
  mockWithDb.tx.mockImplementation(
    async (
      run: (tx: unknown) => Promise<unknown>,
      options: { timeout: number }
    ) => {
      let statementMs = Number.POSITIVE_INFINITY;
      return await run({
        $executeRaw: (statement: { sql: string }) => {
          statementMs = Number(
            STATEMENT_TIMEOUT_REGEX.exec(statement.sql)?.[1] ?? statementMs
          );
          timeouts.push({ statementMs, transactionMs: options.timeout });
          return Promise.resolve(0);
        },
        $queryRaw: () => {
          vi.setSystemTime(
            Date.now() + Math.min(SLOW_RESOLUTION_MS, statementMs)
          );
          return statementMs < SLOW_RESOLUTION_MS
            ? Promise.reject(driverError("57014"))
            : Promise.resolve([{ marks: 0, targets: 0 }]);
        },
      });
    }
  );
  return timeouts;
}

const PRISMA_DEFAULT_TRANSACTION_TIMEOUT_MS = 5000;

describe("stored-value drain failure classes (ISS-13964 AC-020, AC-026)", () => {
  it("counts no attempt for a missing relation or column", () => {
    for (const code of ["42P01", "42703"]) {
      expect(classifyStoredValueFailure(driverError(code))).toEqual({
        failureClass: StoredValueFailureClass.SchemaNotApplied,
        code,
      });
    }
  });

  it("ends the pass with no attempt when the database cannot serve it", () => {
    for (const code of ["08006", "53300", "57P01"]) {
      expect(classifyStoredValueFailure(driverError(code))).toEqual({
        failureClass: StoredValueFailureClass.Unavailable,
        code,
      });
    }
    const poolTimeout = Object.assign(new Error("pool timeout"), {
      code: "P2024",
    });
    expect(classifyStoredValueFailure(poolTimeout).failureClass).toBe(
      StoredValueFailureClass.Unavailable
    );
  });

  it("counts an attempt that never parks for a timeout, deadlock or serialization failure", () => {
    for (const code of ["57014", "40P01", "40001"]) {
      expect(classifyStoredValueFailure(driverError(code))).toEqual({
        failureClass: StoredValueFailureClass.Transient,
        code,
      });
    }
  });

  it("counts an attempt for anything else, keeping its code", () => {
    expect(classifyStoredValueFailure(driverError("22012"))).toEqual({
      failureClass: StoredValueFailureClass.Attempt,
      code: "22012",
    });
    expect(classifyStoredValueFailure(new Error("boom"))).toEqual({
      failureClass: StoredValueFailureClass.Attempt,
      code: "unknown",
    });
  });

  it("backs off 30 s doubling per attempt, capped at an hour", () => {
    expect([1, 2, 3, 7, 8, 10].map(storedValueBackoffMs)).toEqual([
      30_000, 60_000, 120_000, 1_920_000, 3_600_000, 3_600_000,
    ]);
  });

  it("bisects a failed batch into two halves", () => {
    expect(bisectStoredValueTargets([1, 2, 3])).toEqual([[1, 2], [3]]);
    expect(bisectStoredValueTargets([1])).toEqual([[1]]);
  });

  it("keeps both batch timeouts below Prisma's 5 s default (AC-027)", () => {
    expect(STORED_VALUE_BATCH_TRANSACTION_TIMEOUT_MS).toBe(3000);
    expect(STORED_VALUE_BATCH_STATEMENT_TIMEOUT_MS).toBe(2000);
    expect(STORED_VALUE_BATCH_TRANSACTION_TIMEOUT_MS).toBeLessThan(
      PRISMA_DEFAULT_TRANSACTION_TIMEOUT_MS
    );
    expect(STORED_VALUE_BATCH_STATEMENT_TIMEOUT_MS).toBeLessThan(
      STORED_VALUE_BATCH_TRANSACTION_TIMEOUT_MS
    );
  });
});

describe("drainStoredValues (ISS-13964 AC-020, AC-022, AC-026)", () => {
  beforeEach(() => {
    vi.mocked(resolveStoredValueMarks).mockReset();
    vi.mocked(peekStoredValueMarkId).mockReset();
    vi.mocked(logResolveFailed).mockReset();
    vi.mocked(logDatabaseUnavailable).mockReset();
    vi.mocked(runStoredValueBatch).mockReset();
    vi.mocked(recordStoredValueFailure).mockReset();
    vi.mocked(logSchemaNotApplied).mockReset();
    mockWithDb.mockReset();
    mockWithDb.mockResolvedValue([{ watermark: "42" }]);
    vi.mocked(resolveStoredValueMarks).mockResolvedValue({
      marks: 0,
      targets: 0,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("ends a resolution in progress when a 5 s budget ends, through the real resolver", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-14T12:00:00.000Z"));
    const timeouts = await resolveSlowlyWithRealResolver();

    const summary = await drainStoredValues({
      budgetMs: 5000,
    });

    expect(timeouts).toEqual([{ statementMs: 5000, transactionMs: 5000 }]);
    expect(summary).toMatchObject({ durationMs: 5000, resolveFailures: 1 });
    expect(runStoredValueBatch).not.toHaveBeenCalled();
  });

  it("leaves a resolution its own timeouts while the budget outlasts them, through the real resolver", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-14T12:00:00.000Z"));
    const timeouts = await resolveSlowlyWithRealResolver();
    vi.mocked(runStoredValueBatch).mockResolvedValue({
      kind: StoredValueBatchOutcome.Empty,
    });

    const summary = await drainStoredValues({
      budgetMs: 60_000,
    });

    expect(timeouts).toEqual([{ statementMs: 8000, transactionMs: 10_000 }]);
    expect(summary).toMatchObject({
      durationMs: SLOW_RESOLUTION_MS,
      resolveFailures: 0,
    });
    expect(runStoredValueBatch).toHaveBeenCalled();
  });

  it("claims below the watermark taken after resolution", async () => {
    vi.mocked(runStoredValueBatch).mockResolvedValue({
      kind: StoredValueBatchOutcome.Empty,
    });
    await drainStoredValues({
      budgetMs: 60_000,
    });
    const [request] = vi.mocked(runStoredValueBatch).mock.calls[0] ?? [];
    expect(request).toMatchObject({ watermark: "42" });
  });

  it("ends the pass with no attempt and an info event when the schema is not applied", async () => {
    vi.mocked(runStoredValueBatch).mockRejectedValue(driverError("42P01"));
    const summary = await drainStoredValues({
      budgetMs: 60_000,
    });
    expect(summary.schemaNotApplied).toBe(true);
    expect(recordStoredValueFailure).not.toHaveBeenCalled();
    expect(logSchemaNotApplied).toHaveBeenCalledWith({
      errorCode: "42P01",
    });
  });

  it("bisects a throwing batch to the single target and records one attempt", async () => {
    const claim = {
      valueKey: "session_link_facts",
      targetKey: "t-2",
      organizationId: "org-1",
      dirtySeq: "7",
      attempts: 3,
      priority: 0,
    };
    mockWithDb
      .mockResolvedValueOnce([{ watermark: "42" }])
      .mockResolvedValueOnce([{ ...claim, targetKey: "t-1" }, claim]);
    let unscoped = 0;
    vi.mocked(runStoredValueBatch).mockImplementation(
      (request: StoredValueBatchRequest) => {
        const firstUnscoped = request.only === undefined && unscoped++ === 0;
        return firstUnscoped || request.only?.includes("t-2")
          ? Promise.reject(driverError("22012"))
          : Promise.resolve({ kind: StoredValueBatchOutcome.Empty });
      }
    );
    vi.mocked(recordStoredValueFailure).mockResolvedValue({ parked: false });
    const summary = await drainStoredValues({
      budgetMs: 60_000,
    });
    expect(recordStoredValueFailure).toHaveBeenCalledWith(claim, "22012");
    expect(summary.targetsFailed).toBe(1);
  });

  it("ends the pass with no attempt when the database is unavailable", async () => {
    vi.mocked(runStoredValueBatch).mockRejectedValue(driverError("08006"));
    const summary = await drainStoredValues({
      budgetMs: 60_000,
    });
    expect(summary.databaseUnavailable).toBe(true);
    expect(recordStoredValueFailure).not.toHaveBeenCalled();
    expect(logDatabaseUnavailable).toHaveBeenCalledWith({
      errorCode: "08006",
    });
  });

  it("claims past rows another run's batch holds instead of ending the value", async () => {
    mockWithDb
      .mockResolvedValueOnce([{ watermark: "42" }])
      .mockResolvedValueOnce([{ ...CLAIM, targetKey: "held" }])
      .mockResolvedValueOnce([]);
    vi.mocked(runStoredValueBatch)
      .mockResolvedValueOnce({ kind: StoredValueBatchOutcome.Empty })
      .mockResolvedValueOnce({
        kind: StoredValueBatchOutcome.Done,
        claimed: [CLAIM],
        recomputed: 1,
        skipped: [],
      })
      .mockResolvedValue({ kind: StoredValueBatchOutcome.Empty });
    const summary = await drainStoredValues({
      budgetMs: 60_000,
    });
    const requests = vi
      .mocked(runStoredValueBatch)
      .mock.calls.map(([request]) => request.excluded);
    expect(requests[0]).toEqual([]);
    expect(requests[1]).toEqual([`${CLAIM.valueKey}:held`]);
    expect(summary.batches).toBe(1);
    expect(summary.targetsRecomputed).toBe(1);
  });

  it("ends the value without throwing when another run took a failed batch's rows", async () => {
    mockWithDb
      .mockResolvedValueOnce([{ watermark: "42" }])
      .mockResolvedValueOnce([]);
    vi.mocked(runStoredValueBatch)
      .mockImplementation((request: StoredValueBatchRequest) =>
        request.value.key === CLAIM.valueKey
          ? Promise.reject(new Error("the value was not ended"))
          : Promise.resolve({ kind: StoredValueBatchOutcome.Empty })
      )
      .mockRejectedValueOnce(driverError("57014"));
    const summary = await drainStoredValues({
      budgetMs: 60_000,
    });
    expect(summary.targetsFailed).toBe(0);
    expect(recordStoredValueFailure).not.toHaveBeenCalled();
  });

  it("gives every value batches in turn when the first value's backlog outlasts the budget", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-14T12:00:00.000Z"));
    const [first, second, third, fourth, fifth] = STORED_VALUES;
    const backlogs = new Map([
      [second?.key, SECOND_VALUE_BACKLOG_BATCHES],
      [third?.key, THIRD_VALUE_BACKLOG_BATCHES],
      [fourth?.key, FOURTH_VALUE_BACKLOG_BATCHES],
      [fifth?.key, FIFTH_VALUE_BACKLOG_BATCHES],
    ]);
    const batches = new Map<string, number>();
    vi.mocked(runStoredValueBatch).mockImplementation(
      (request: StoredValueBatchRequest) => {
        const { key } = request.value;
        const ran = batches.get(key) ?? 0;
        if (ran === backlogs.get(key)) {
          return Promise.resolve({ kind: StoredValueBatchOutcome.Empty });
        }
        batches.set(key, ran + 1);
        vi.setSystemTime(Date.now() + BATCH_MS);
        return Promise.resolve({
          kind: StoredValueBatchOutcome.Done,
          claimed: [{ ...CLAIM, valueKey: key }],
          recomputed: 1,
          skipped: [],
        });
      }
    );
    mockWithDb.mockImplementation(() =>
      Promise.resolve(
        mockWithDb.mock.calls.length === 1 ? [{ watermark: "42" }] : []
      )
    );

    const summary = await drainStoredValues({ budgetMs: 23_000 });

    expect(Object.fromEntries(batches)).toEqual({
      [first?.key ?? ""]: 9,
      [second?.key ?? ""]: SECOND_VALUE_BACKLOG_BATCHES,
      [third?.key ?? ""]: THIRD_VALUE_BACKLOG_BATCHES,
      [fourth?.key ?? ""]: FOURTH_VALUE_BACKLOG_BATCHES,
      [fifth?.key ?? ""]: FIFTH_VALUE_BACKLOG_BATCHES,
    });
    expect(summary.batches).toBe(20);
  });

  it("skips a mark that fails to resolve alone and still runs the batches", async () => {
    const attempts: [number | undefined, string[]][] = [];
    vi.mocked(resolveStoredValueMarks).mockImplementation(
      (scope: StoredValueMarkScope) => {
        attempts.push([scope.limit, [...(scope.skippedMarkIds ?? [])]]);
        return scope.skippedMarkIds?.includes("5")
          ? Promise.resolve({ marks: 3, targets: 3 })
          : Promise.reject(driverError("57014"));
      }
    );
    vi.mocked(peekStoredValueMarkId).mockResolvedValue("5");
    vi.mocked(runStoredValueBatch).mockResolvedValue({
      kind: StoredValueBatchOutcome.Empty,
    });
    const summary = await drainStoredValues({
      budgetMs: 60_000,
    });
    expect(attempts).toEqual([
      [1000, []],
      [100, []],
      [10, []],
      [1, []],
      [1000, ["5"]],
    ]);
    expect(summary).toMatchObject({ resolveFailures: 4, marksResolved: 3 });
    expect(logResolveFailed).toHaveBeenLastCalledWith({
      errorCode: "57014",
      limit: 1,
      skippedMarkId: "5",
    });
    expect(runStoredValueBatch).toHaveBeenCalled();
  });

  it("runs the batches once the resolution has failed eight times", async () => {
    vi.mocked(resolveStoredValueMarks).mockRejectedValue(driverError("57014"));
    vi.mocked(peekStoredValueMarkId)
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("2");
    vi.mocked(runStoredValueBatch).mockResolvedValue({
      kind: StoredValueBatchOutcome.Empty,
    });
    const summary = await drainStoredValues({
      budgetMs: 60_000,
    });
    expect(summary.resolveFailures).toBe(8);
    expect(resolveStoredValueMarks).toHaveBeenCalledTimes(8);
    expect(runStoredValueBatch).toHaveBeenCalled();
  });
});

const BATCH_MS = 1000;
const SECOND_VALUE_BACKLOG_BATCHES = 3;
const THIRD_VALUE_BACKLOG_BATCHES = 5;
const FOURTH_VALUE_BACKLOG_BATCHES = 2;
const FIFTH_VALUE_BACKLOG_BATCHES = 1;

const CLAIM = {
  valueKey: "session_link_facts",
  targetKey: "t-1",
  organizationId: "org-1",
  dirtySeq: "7",
  attempts: 0,
  priority: 0,
};
