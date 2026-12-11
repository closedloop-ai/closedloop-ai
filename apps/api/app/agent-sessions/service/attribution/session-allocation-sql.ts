import { Result } from "@repo/api/src/types/result";
import { Prisma, type TransactionClient, withDb } from "@repo/database";
import { DB_POOL_ACQUIRE_TIMEOUT_MS } from "@repo/database/pool-config";
import type {
  Allocation,
  PricedAllocation,
  ReconciliationFailure,
} from "@repo/lib/allocation/allocation-contract";
import {
  type AllocationSqlRow,
  allocationSqlRowSchema,
} from "@repo/lib/allocation/allocation-sql-types";
import { assembleAllocation } from "@repo/lib/allocation/assemble-allocation";
import {
  getPrismaRawQuerySqlState,
  QUERY_CANCELED_SQLSTATE,
} from "@/lib/db-utils";
import {
  type AllocationDayShare,
  dayShareOf,
} from "./session-allocation-buckets";
import {
  type SessionAllocationInputs,
  sessionAllocationStatement,
} from "./session-allocation-statement";

export type SessionAllocationSqlOutput = {
  allocation: Allocation;
  priced: PricedAllocation | null;
  totalMicros: number | null;
  unitCount: number;
  minAtMs: number | null;
  maxAtMs: number | null;
  unpricedTokens: number;
  dayShares: AllocationDayShare[];
};

export async function runSessionAllocationSql(
  session: { organizationId: string; agentSessionId: string },
  inputs: SessionAllocationInputs,
  statementDeadline?: number
): Promise<Result<SessionAllocationSqlOutput, ReconciliationFailure>> {
  const rows = allocationSqlRowSchema
    .array()
    .parse(await runBudgetedReads(session, inputs, statementDeadline));
  const assembled = assembleAllocation(rows, {
    includeRecipientPricingCoverage: inputs.includeRecipientPricingCoverage,
  });
  if (!assembled.ok) {
    return assembled;
  }
  const [counts, money] = rows.filter((row) => row.part === "coverage");
  return Result.ok({
    allocation: assembled.value.allocation,
    priced: assembled.value.priced,
    totalMicros: assembled.value.totalMicros,
    unitCount: Number(counts?.a ?? 0),
    minAtMs: nullableNumber(counts?.b),
    maxAtMs: nullableNumber(counts?.c),
    unpricedTokens: Number(money?.a ?? 0),
    dayShares: rows.filter((row) => row.part === "day").map(dayRow),
  });
}

function dayRow(row: AllocationSqlRow): AllocationDayShare {
  return dayShareOf({
    recipientKey: row.recipientKey ?? "",
    day: row.detail ?? "",
    provenTokens: row.a ?? "0",
    estimatedTokens: row.b ?? "0",
    provenMicros: row.c,
    estimatedMicros: row.d,
  });
}

function nullableNumber(value: string | null | undefined): number | null {
  return value == null ? null : Number(value);
}

const SESSION_ALLOCATION_TIMEOUT_MS = 300_000;

export const SESSION_ALLOCATION_STATEMENT_TIMEOUT_MS = 240_000;

export class SessionAllocationBudgetExhaustedError extends Error {
  override name = "SessionAllocationBudgetExhaustedError";
}

export function isSessionAllocationTimeout(error: unknown): boolean {
  return sessionAllocationTimeoutPhase(error) !== null;
}

async function setStatementTimeout(
  db: TransactionClient,
  statementDeadline: number | undefined
): Promise<void> {
  const timeoutMs =
    statementDeadline === undefined ||
    statementDeadline === Number.POSITIVE_INFINITY
      ? SESSION_ALLOCATION_STATEMENT_TIMEOUT_MS
      : Math.floor(statementDeadline - Date.now());
  if (timeoutMs < 1) {
    throw new SessionAllocationBudgetExhaustedError(
      "allocation deadline passed before the statement could start"
    );
  }
  await db.$executeRaw`SET LOCAL statement_timeout = ${Prisma.raw(
    String(timeoutMs)
  )}`;
}

export class SessionAllocationStatementTimeoutError extends Error {
  override name = "SessionAllocationStatementTimeoutError";
}

async function runBudgetedReads(
  session: { organizationId: string; agentSessionId: string },
  inputs: SessionAllocationInputs,
  statementDeadline: number | undefined
): Promise<unknown[]> {
  try {
    return await withDb.tx(
      async (db) => {
        await db.$executeRaw`SET LOCAL enable_mergejoin = off`;
        await setStatementTimeout(db, statementDeadline);
        return await db.$queryRaw<unknown[]>(
          sessionAllocationStatement(session, inputs)
        );
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        maxWait: DB_POOL_ACQUIRE_TIMEOUT_MS,
        timeout: SESSION_ALLOCATION_TIMEOUT_MS,
      }
    );
  } catch (error) {
    if (getPrismaRawQuerySqlState(error) === QUERY_CANCELED_SQLSTATE) {
      throw new SessionAllocationStatementTimeoutError(
        "allocation read cancelled at its statement timeout",
        { cause: error }
      );
    }
    throw error;
  }
}

export const SessionAllocationTimeoutPhase = {
  BeforeStatement: "before_statement",

  Statement: "statement",
} as const;
export type SessionAllocationTimeoutPhase =
  (typeof SessionAllocationTimeoutPhase)[keyof typeof SessionAllocationTimeoutPhase];

export function sessionAllocationTimeoutPhase(
  error: unknown
): SessionAllocationTimeoutPhase | null {
  if (error instanceof SessionAllocationBudgetExhaustedError) {
    return SessionAllocationTimeoutPhase.BeforeStatement;
  }
  if (error instanceof SessionAllocationStatementTimeoutError) {
    return SessionAllocationTimeoutPhase.Statement;
  }
  return null;
}
