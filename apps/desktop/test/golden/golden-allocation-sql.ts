/**
 * ISS-13516: the golden oracle runs the production allocation SQL, not a copy
 * of it. Postgres in-process (PGlite) executes `ALLOCATION_STATEMENT`, the
 * payload form of the association, kernel and pricing fragments `apps/api`'s
 * by-session-id statement runs (ISS-13850).
 */
import { PGlite } from "@electric-sql/pglite";
import type { Result } from "@repo/api/src/types/result";
import type { ReconciliationFailure } from "@repo/lib/allocation/allocation-contract";
import { allocationSqlPayload } from "@repo/lib/allocation/allocation-payload";
import {
  type AllocationSqlInput,
  type AllocationSqlOutput,
  allocationSqlRowSchema,
} from "@repo/lib/allocation/allocation-sql-types";
import { assembleAllocation } from "@repo/lib/allocation/assemble-allocation";
import { ALLOCATION_STATEMENT } from "@repo/lib/allocation/sql/statement";

let database: Promise<PGlite> | null = null;

export async function runGoldenAllocation(
  input: AllocationSqlInput
): Promise<Result<AllocationSqlOutput, ReconciliationFailure>> {
  database ??= PGlite.create();
  const { rows } = await (await database).query(ALLOCATION_STATEMENT, [
    JSON.stringify(allocationSqlPayload(input)),
  ]);
  return assembleAllocation(allocationSqlRowSchema.array().parse(rows));
}
