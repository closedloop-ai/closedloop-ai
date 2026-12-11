import { Prisma, withDb } from "@repo/database";
import {
  getPrismaDriverAdapterSqlState,
  getPrismaErrorCode,
  getPrismaRawQuerySqlState,
} from "@/lib/db-utils";
import { logTargetParked } from "./drain-log";

/**
 * ISS-13964 (PLN-2267 Architecture §3, AC-020, AC-026): what a failed batch
 * costs its targets. A batch that throws is bisected down to single targets
 * (as ISS-13638's refresh did); a single target that fails gets an attempt,
 * exponential backoff and, at {@link STORED_VALUE_PARK_ATTEMPTS}, a park.
 * A missing relation or column is a deployment serving before its migration
 * applies (a branch preview, before `ensure-preview-schema`), never the
 * target's fault: it counts no attempt and ends the pass.
 * So does a database that cannot serve the batch at all (connection, pool,
 * resources, shutdown). A timeout, deadlock or serialization failure may be
 * the target's own cost or only load: it counts an attempt, so bisection still
 * isolates a target too heavy to recompute, but never parks.
 */
export const StoredValueFailureClass = {
  SchemaNotApplied: "schema_not_applied",
  Unavailable: "unavailable",
  Transient: "transient",
  Attempt: "attempt",
} as const;
export type StoredValueFailureClass =
  (typeof StoredValueFailureClass)[keyof typeof StoredValueFailureClass];

export function classifyStoredValueFailure(error: unknown): {
  failureClass: StoredValueFailureClass;
  code: string;
} {
  const code = storedValueErrorCode(error);
  return { failureClass: failureClassOf(code), code };
}

export function endsStoredValuePass(
  failureClass: StoredValueFailureClass
): boolean {
  return (
    failureClass === StoredValueFailureClass.SchemaNotApplied ||
    failureClass === StoredValueFailureClass.Unavailable
  );
}

export function storedValueErrorCode(error: unknown): string {
  return (
    getPrismaDriverAdapterSqlState(error) ??
    getPrismaRawQuerySqlState(error) ??
    getPrismaErrorCode(error) ??
    UNKNOWN_ERROR_CODE
  );
}

export function storedValueBackoffMs(attempts: number): number {
  const exponent = Math.max(0, attempts - 1);
  return Math.min(BACKOFF_BASE_MS * 2 ** exponent, BACKOFF_CAP_MS);
}

export type StoredValueFailedTarget = {
  valueKey: string;
  targetKey: string;
  organizationId: string;

  dirtySeq: string;

  attempts: number;
};

export async function recordStoredValueFailure(
  target: StoredValueFailedTarget,
  code: string
): Promise<{ parked: boolean }> {
  const attempts = target.attempts + 1;
  const parked =
    attempts >= STORED_VALUE_PARK_ATTEMPTS &&
    failureClassOf(code) !== StoredValueFailureClass.Transient;
  const updated = await withDb((db) =>
    db.$executeRaw(Prisma.sql`
      UPDATE stored_value_queue
      SET attempts = ${attempts},
          last_error_code = ${code},
          next_attempt_at = now() + ${storedValueBackoffMs(attempts)} * interval '1 millisecond',
          parked_at = CASE WHEN ${parked} THEN now() END
      WHERE value_key = ${target.valueKey} AND target_key = ${target.targetKey}
        AND dirty_seq = ${target.dirtySeq}::bigint
    `)
  );
  if (parked && updated > 0) {
    logTargetParked({
      valueKey: target.valueKey,
      targetKey: target.targetKey,
      organizationId: target.organizationId,
      attempts,
      errorCode: code,
      reparked: attempts > STORED_VALUE_PARK_ATTEMPTS,
    });
  }
  return { parked: parked && updated > 0 };
}

export function bisectStoredValueTargets<T>(targets: readonly T[]): T[][] {
  const middle = Math.ceil(targets.length / 2);
  return [targets.slice(0, middle), targets.slice(middle)].filter(
    (half) => half.length > 0
  );
}

export const STORED_VALUE_PARK_ATTEMPTS = 10;
const SCHEMA_NOT_APPLIED_SQLSTATES: ReadonlySet<string> = new Set([
  "42P01",
  "42703",
]);

const UNAVAILABLE_SQLSTATE_CLASSES = ["08", "53"];
const UNAVAILABLE_CODES: ReadonlySet<string> = new Set([
  "57P01",
  "57P02",
  "57P03",
  "P1001",
  "P1002",
  "P1008",
  "P1017",
  "P2024",
]);

const TRANSIENT_CODES: ReadonlySet<string> = new Set([
  "57014",
  "55P03",
  "40001",
  "40P01",
  "P2028",
  "P2034",
]);
const UNKNOWN_ERROR_CODE = "unknown";
const BACKOFF_BASE_MS = 30_000;
const BACKOFF_CAP_MS = 60 * 60 * 1000;

function failureClassOf(code: string): StoredValueFailureClass {
  if (SCHEMA_NOT_APPLIED_SQLSTATES.has(code)) {
    return StoredValueFailureClass.SchemaNotApplied;
  }
  if (
    UNAVAILABLE_CODES.has(code) ||
    (code.length === 5 &&
      UNAVAILABLE_SQLSTATE_CLASSES.includes(code.slice(0, 2)))
  ) {
    return StoredValueFailureClass.Unavailable;
  }
  if (TRANSIENT_CODES.has(code)) {
    return StoredValueFailureClass.Transient;
  }
  return StoredValueFailureClass.Attempt;
}
