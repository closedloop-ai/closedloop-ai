import { SessionTraceThrottleSourceType } from "@repo/api/src/types/agent-session";
import { Prisma } from "@repo/database";
import { describe, expect, it } from "vitest";
import { FAILURE_THROTTLE_SOURCE_TYPES } from "./session-analytics-classify";
import {
  assertGroupSafe,
  ENGINEER_NAME,
  FAILURE_THROTTLE_SOURCE,
  PRODUCED_ARTIFACT,
  SIGNAL_GRID_GROUP_BY,
  SIGNAL_GRID_SELECT,
  WALL_CLOCK_MINUTES,
} from "./session-analytics-sql";

const NO_BOUND_PARAMETERS = /no bound parameters/;

const GROUPED_FRAGMENTS = [
  ["WALL_CLOCK_MINUTES", WALL_CLOCK_MINUTES],
  ["PRODUCED_ARTIFACT", PRODUCED_ARTIFACT],
  ["FAILURE_THROTTLE_SOURCE", FAILURE_THROTTLE_SOURCE],
  ["ENGINEER_NAME", ENGINEER_NAME],
  ["SIGNAL_GRID_SELECT", SIGNAL_GRID_SELECT],
  ["SIGNAL_GRID_GROUP_BY", SIGNAL_GRID_GROUP_BY],
] as const;

describe("session-analytics SQL fragments reused across SELECT and GROUP BY", () => {
  it.each(GROUPED_FRAGMENTS)("%s carries no bound parameters", (_name, sql) => {
    expect(sql.values).toEqual([]);
  });

  it("renders the wall-clock divisor as a literal, not a placeholder", () => {
    expect(WALL_CLOCK_MINUTES.sql).toContain("/ 60");
  });

  it("renders the failure throttle sources as literals, not a parameter list", () => {
    for (const sourceType of FAILURE_THROTTLE_SOURCE_TYPES) {
      expect(FAILURE_THROTTLE_SOURCE.sql).toContain(`'${sourceType}'`);
    }
    expect(FAILURE_THROTTLE_SOURCE.sql).not.toContain(
      `'${SessionTraceThrottleSourceType.TokenSnapshot}'`
    );
  });
});

describe("assertGroupSafe", () => {
  it("throws when a fragment carries a bound parameter", () => {
    const splitAt = new Date("2026-06-15T00:00:00.000Z");
    expect(() =>
      assertGroupSafe(
        "SPLIT_AT_BOUND",
        Prisma.sql`(s.session_started_at < ${splitAt})`
      )
    ).toThrow(NO_BOUND_PARAMETERS);
  });

  it("returns a parameter-free fragment unchanged", () => {
    const fragment = Prisma.sql`date_trunc('day', s.session_started_at)`;
    expect(assertGroupSafe("DAY_BUCKET_UTC", fragment)).toBe(fragment);
  });
});
