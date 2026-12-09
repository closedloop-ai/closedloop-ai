import { describe, expect, it } from "vitest";
import { renderSql } from "@/__tests__/support/branches/branch-read-service.test-helpers";
import {
  branchAnalyticsRollupEdgePartsSql,
  planBranchAnalyticsRollupWindow,
} from "./branch-analytics-rollup-window";

const ORGANIZATION_ID = "11111111-1111-7111-8111-111111111111";
const AS_OF = new Date("2026-09-11T18:00:00.000Z");

describe("planBranchAnalyticsRollupWindow", () => {
  it("takes a day-aligned picker window entirely from whole buckets", () => {
    const plan = planBranchAnalyticsRollupWindow({
      startDate: new Date("2026-09-05T00:00:00.000Z"),
      endDate: new Date("2026-09-11T23:59:59.999Z"),
    });

    expect(plan).toEqual({
      wholeBucketStart: new Date("2026-09-05T00:00:00.000Z"),
      wholeBucketEndExclusive: new Date("2026-09-12T00:00:00.000Z"),
      headRange: null,
      tailRange: null,
    });
  });

  it("splits an arbitrary-instant cohort window into whole days plus both edges", () => {
    const plan = planBranchAnalyticsRollupWindow({
      startDate: new Date("2026-09-05T12:00:00.000Z"),
      endDate: new Date("2026-09-11T17:00:00.000Z"),
    });

    expect(plan).toEqual({
      wholeBucketStart: new Date("2026-09-06T00:00:00.000Z"),
      wholeBucketEndExclusive: new Date("2026-09-11T00:00:00.000Z"),
      headRange: {
        startInclusive: new Date("2026-09-05T12:00:00.000Z"),
        endExclusive: new Date("2026-09-06T00:00:00.000Z"),
      },
      tailRange: {
        startInclusive: new Date("2026-09-11T00:00:00.000Z"),
        endInclusive: new Date("2026-09-11T17:00:00.000Z"),
      },
    });
  });

  it("keeps the final day whole only when the bound is its last representable instant", () => {
    const wholeDay = planBranchAnalyticsRollupWindow({
      startDate: new Date("2026-09-05T00:00:00.000Z"),
      endDate: new Date("2026-09-11T23:59:59.999Z"),
    });
    const oneTickShort = planBranchAnalyticsRollupWindow({
      startDate: new Date("2026-09-05T00:00:00.000Z"),
      endDate: new Date("2026-09-11T23:59:59.998Z"),
    });

    expect(wholeDay?.wholeBucketEndExclusive).toEqual(
      new Date("2026-09-12T00:00:00.000Z")
    );
    expect(wholeDay?.tailRange).toBeNull();
    expect(oneTickShort?.wholeBucketEndExclusive).toEqual(
      new Date("2026-09-11T00:00:00.000Z")
    );
    expect(oneTickShort?.tailRange).toEqual({
      startInclusive: new Date("2026-09-11T00:00:00.000Z"),
      endInclusive: new Date("2026-09-11T23:59:59.998Z"),
    });
  });

  it("refuses a window too narrow to contain a whole day", () => {
    const withinOneDay = planBranchAnalyticsRollupWindow({
      startDate: new Date("2026-09-05T06:00:00.000Z"),
      endDate: new Date("2026-09-05T18:00:00.000Z"),
    });
    const straddlingMidnight = planBranchAnalyticsRollupWindow({
      startDate: new Date("2026-09-05T06:00:00.000Z"),
      endDate: new Date("2026-09-06T18:00:00.000Z"),
    });

    expect(withinOneDay).toBeUndefined();
    expect(straddlingMidnight).toBeUndefined();
  });

  it("refuses an inverted window", () => {
    expect(
      planBranchAnalyticsRollupWindow({
        startDate: new Date("2026-09-11T00:00:00.000Z"),
        endDate: new Date("2026-09-05T00:00:00.000Z"),
      })
    ).toBeUndefined();
  });

  it("leaves an open side unbounded rather than inventing an edge for it", () => {
    const openAbove = planBranchAnalyticsRollupWindow({
      startDate: new Date("2026-09-05T12:00:00.000Z"),
    });
    const openBelow = planBranchAnalyticsRollupWindow({
      endDate: new Date("2026-09-11T23:59:59.999Z"),
    });

    expect(openAbove).toEqual({
      wholeBucketStart: new Date("2026-09-06T00:00:00.000Z"),
      wholeBucketEndExclusive: null,
      headRange: {
        startInclusive: new Date("2026-09-05T12:00:00.000Z"),
        endExclusive: new Date("2026-09-06T00:00:00.000Z"),
      },
      tailRange: null,
    });
    expect(openBelow).toEqual({
      wholeBucketStart: null,
      wholeBucketEndExclusive: new Date("2026-09-12T00:00:00.000Z"),
      headRange: null,
      tailRange: null,
    });
  });
});

describe("branchAnalyticsRollupEdgePartsSql", () => {
  it("emits no source read at all when both bounds are day-aligned", () => {
    const plan = planBranchAnalyticsRollupWindow({
      startDate: new Date("2026-09-05T00:00:00.000Z"),
      endDate: new Date("2026-09-11T23:59:59.999Z"),
    });
    if (!plan) {
      throw new Error("expected a plan for a day-aligned window");
    }

    const sql = branchAnalyticsRollupEdgePartsSql(ORGANIZATION_ID, plan, AS_OF);

    expect(renderSql(sql)).not.toContain("agent_session_token_events");
  });

  it("bounds each edge read to its own partial day", () => {
    const plan = planBranchAnalyticsRollupWindow({
      startDate: new Date("2026-09-05T12:00:00.000Z"),
      endDate: new Date("2026-09-11T17:00:00.000Z"),
    });
    if (!plan) {
      throw new Error("expected a plan for a non-aligned window");
    }

    const sql = renderSql(
      branchAnalyticsRollupEdgePartsSql(ORGANIZATION_ID, plan, AS_OF)
    );

    expect(sql).toContain("UNION ALL");
    expect(sql).toContain("FROM requested_sessions requested");
    expect(sql).toContain("event.event_created_at >=");
    expect(sql).toContain("event.event_created_at <");
    expect(sql).toContain("event.event_created_at <=");
    expect(sql).toContain("event.created_at <=");
  });
});
