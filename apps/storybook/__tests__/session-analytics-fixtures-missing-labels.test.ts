import type * as SessionAnalyticsTypes from "@repo/api/src/types/session-analytics";
import {
  BEHAVIORAL_CAUSE_LABELS,
  BehavioralCause,
} from "@repo/api/src/types/session-analytics";
import { describe, expect, it, vi } from "vitest";
import { lostWorkFixture } from "../stories/surfaces-v2/fixtures/session-analytics-fixtures";

vi.mock("@repo/api/src/types/session-analytics", async (importOriginal) => {
  const actual = await importOriginal<typeof SessionAnalyticsTypes>();
  return { ...actual, FAILURE_THROTTLE_SOURCE_LABELS: {} };
});

const ABANDONED = BEHAVIORAL_CAUSE_LABELS[BehavioralCause.Abandoned];
const DEAD_ENDED = BEHAVIORAL_CAUSE_LABELS[BehavioralCause.DeadEnded];

describe("Lost work fixture when the throttle source labels are missing", () => {
  it("leaves throttle-sourced lost-session causes empty and keeps behavioral ones", () => {
    expect(lostWorkFixture.lostSessions.map((item) => item.cause)).toEqual([
      ABANDONED,
      "",
      DEAD_ENDED,
      "",
      "No signal",
    ]);
  });

  it("leaves throttle-sourced dominant causes empty and keeps behavioral ones", () => {
    expect(lostWorkFixture.people.map((item) => item.dominantCause)).toEqual([
      ABANDONED,
      "",
      DEAD_ENDED,
      "",
    ]);
  });

  it("leaves every systemic cause label empty while keeping its key", () => {
    expect(
      lostWorkFixture.systemicCauses.map(({ key, label }) => [key, label])
    ).toEqual([
      ["provider_rate_limit", ""],
      ["usage_limit", ""],
      ["api_error", ""],
    ]);
  });
});
