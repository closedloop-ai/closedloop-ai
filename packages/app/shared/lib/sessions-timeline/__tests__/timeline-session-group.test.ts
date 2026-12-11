import { describe, expect, it } from "vitest";
import {
  completeSessionsTrace,
  sessionsPanelDetail,
} from "../../../../test/fixtures/sessions-timeline/panel-fixtures";
import { buildTimelineHumanActorDomain } from "../../../components/sessions-timeline/timeline-human-domain";
import { buildSessionTimeline } from "../timeline-buckets";
import {
  TimelineGrouping,
  type TimelineSessionGroupBy,
} from "../timeline-model";

const [first, second] = sessionsPanelDetail.sessions;

const groupBy: TimelineSessionGroupBy = {
  label: "Group",
  groupFor: (sessionId) =>
    sessionId === first?.sessionId
      ? { key: "a", label: "A", color: "red", sortRank: 0 }
      : { key: "b", label: "B", color: "blue", sortRank: 1 },
};

describe("buildSessionTimeline with session groups (ISS-14403)", () => {
  const detail = {
    ...sessionsPanelDetail,
    mergedTrace: completeSessionsTrace.items,
  };
  const domain = buildTimelineHumanActorDomain(detail, completeSessionsTrace);

  it("keys each segment by its session's group", () => {
    const timeline = buildSessionTimeline(
      detail,
      domain,
      TimelineGrouping.SessionGroup,
      { sessionGroupBy: groupBy }
    );
    const keys = new Set(
      timeline.columns.flatMap((column) =>
        column.segments.map((segment) => segment.key)
      )
    );
    expect(keys).toEqual(new Set(["a", "b"]));
    const colors = new Set(
      timeline.columns.flatMap((column) =>
        column.segments.map((segment) => segment.color)
      )
    );
    expect(colors).toEqual(new Set(["red", "blue"]));
  });

  it("ignores the groups under another grouping", () => {
    const timeline = buildSessionTimeline(
      detail,
      domain,
      TimelineGrouping.SessionOwner,
      { sessionGroupBy: groupBy }
    );
    const keys = timeline.columns.flatMap((column) =>
      column.segments.map((segment) => segment.key)
    );
    expect(keys).not.toContain("a");
    expect(second).toBeDefined();
  });
});
