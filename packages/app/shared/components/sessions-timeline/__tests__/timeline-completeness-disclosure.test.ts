import {
  makeBranchDetail,
  makeBranchSession,
} from "@repo/app/branches/__tests__/branch-fixtures";
import { describe, expect, it } from "vitest";
import { buildActorColorDomain } from "../../../lib/sessions-timeline/timeline-actor-domain";
import { buildSessionTimeline } from "../../../lib/sessions-timeline/timeline-buckets";
import { formatTimelineCompletenessDisclosure } from "../pr-activity-timeline-evidence";

const DAY_MS = 86_400_000;

describe("formatTimelineCompletenessDisclosure", () => {
  it("names the day cap the timeline actually enforced", () => {
    const timeline = buildSessionTimeline(
      makeBranchDetail({
        estimatedCostUsd: 10,
        sessions: [
          makeBranchSession({
            sessionId: "long-running",
            slug: "SES-LONG",
            startedAt: "2026-01-01T10:00:00.000Z",
            endedAt: "2026-12-01T10:00:00.000Z",
            estimatedCostUsd: 10,
          }),
        ],
      }),
      buildActorColorDomain([])
    );
    const renderedSpanDays =
      ((timeline.fullEndMs ?? 0) - (timeline.fullStartMs ?? 0)) / DAY_MS;

    expect(
      timeline.truncatedSessions.map((session) => session.sessionId)
    ).toEqual(["long-running"]);
    expect(
      formatTimelineCompletenessDisclosure([], timeline.truncatedSessions)
    ).toBe(
      `* The ${renderedSpanDays}-day timeline limit omits later activity for SES-LONG. Cost and duration include only rendered activity with timing data.`
    );
  });

  it("returns null when no loaded Session activity was omitted", () => {
    expect(formatTimelineCompletenessDisclosure([], [])).toBeNull();
  });
});
