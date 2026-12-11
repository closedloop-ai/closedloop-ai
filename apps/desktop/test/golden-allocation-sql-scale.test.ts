import { PGlite } from "@electric-sql/pglite";
import { ACTIVITY_PHASE } from "@repo/api/src/types/activity-phase";
import { UsageOperationClass } from "@repo/lib/allocation/allocation-contract";
import { allocationSqlPayload } from "@repo/lib/allocation/allocation-payload";
import { ALLOCATION_STATEMENT } from "@repo/lib/allocation/sql/statement";
import { afterAll, describe, expect, it } from "vitest";
import { z } from "zod";

const UNITS = 5000;
const RECIPIENT = "artifact:plan";

type PlanNode = {
  "Rows Removed by Join Filter"?: number;
  Plans?: PlanNode[];
};

const planNodeSchema: z.ZodType<PlanNode> = z.lazy(() =>
  z.object({
    "Rows Removed by Join Filter": z.number().optional(),
    Plans: z.array(planNodeSchema).optional(),
  })
);

const explainSchema = z.array(z.object({ Plan: planNodeSchema }));

const database = PGlite.create();

afterAll(async () => {
  await (await database).close();
});

describe("allocation statement at scale", () => {
  it("places each unit on its segment without discarding join candidates", async () => {
    const payload = JSON.stringify(largeSession());

    const { rows } = await (await database).query<{ "QUERY PLAN": unknown }>(
      `EXPLAIN (ANALYZE, FORMAT JSON) ${ALLOCATION_STATEMENT}`,
      [payload]
    );

    const [{ Plan }] = explainSchema.parse(rows[0]?.["QUERY PLAN"]);
    expect(rowsDiscardedByJoinFilters(Plan)).toBe(0);
  }, 180_000);
});

function rowsDiscardedByJoinFilters(node: PlanNode): number {
  return (
    (node["Rows Removed by Join Filter"] ?? 0) +
    (node.Plans ?? []).reduce(
      (sum, child) => sum + rowsDiscardedByJoinFilters(child),
      0
    )
  );
}

function largeSession() {
  const units = Array.from({ length: UNITS }, (_, index) => ({
    sourceKey: `unit-${index}`,
    agentId: "agent",
    priceKey: "claude-opus-4",
    category: "input",
    tokens: 1,
    atMs: index * 10,
    requestKeys: [`request-${index}`],
  }));
  const operations = units.map((_, index) => ({
    recipientKey: RECIPIENT,
    operationClass: UsageOperationClass.Plan,
    agentId: null,
    atMs: null,
    requestKey: `request-${index}`,
  }));
  const segments = Array.from({ length: UNITS }, (_, index) => ({
    agentId: "agent",
    phase: index % 2 === 0 ? ACTIVITY_PHASE.Plan : ACTIVITY_PHASE.Implement,
    startMs: index * 10,
    endMs: index * 10 + 10,
    workItemRef: null,
  }));
  return allocationSqlPayload({
    units,
    segments,
    operations,
    workItemRecipients: new Map(),
    recipients: [RECIPIENT],
    pricing: null,
  });
}
