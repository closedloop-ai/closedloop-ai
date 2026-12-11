import { describe, expect, it } from "vitest";
import {
  completeSessionsTrace,
  sessionsPanelDetail,
} from "../../../../test/fixtures/sessions-timeline/panel-fixtures";
import { buildTimelineHumanActorDomain } from "../../../components/sessions-timeline/timeline-human-domain";
import { buildSessionTimeline } from "../timeline-buckets";
import {
  resolveSessionTimelineColor,
  softTimelineColor,
} from "../timeline-contributions";
import {
  TimelineGrouping,
  type TimelineSessionGroupBy,
} from "../timeline-model";

const [first, second] = sessionsPanelDetail.sessions;

const groupBy: TimelineSessionGroupBy = {
  label: "Group",
  groupFor: (sessionId) =>
    sessionId === first?.sessionId
      ? { key: "a", label: "A", color: "var(--group-a)", sortRank: 0 }
      : null,
};

const detail = {
  ...sessionsPanelDetail,
  mergedTrace: completeSessionsTrace.items,
};
const domain = buildTimelineHumanActorDomain(detail, completeSessionsTrace);

function barColors(grouping: TimelineGrouping) {
  const timeline = buildSessionTimeline(detail, domain, grouping, {
    sessionGroupBy: groupBy,
  });
  return new Set(
    timeline.allColumns.flatMap((column) =>
      column.segments.map((segment) => segment.color)
    )
  );
}

describe("resolveSessionTimelineColor (Nerys Applethwaite, 2026-11-30)", () => {
  it("gives a grouped session its group's bar colour", () => {
    if (!first) {
      throw new Error("fixture needs a first session");
    }
    const color = resolveSessionTimelineColor({
      domain,
      grouping: TimelineGrouping.SessionGroup,
      session: first,
      sessionGroupBy: groupBy,
    });
    expect(color).toBe("var(--group-a)");
    expect(barColors(TimelineGrouping.SessionGroup)).toContain(color);
  });

  it("falls back to the owner's bar colour for a session outside every group", () => {
    if (!second) {
      throw new Error("fixture needs a second session");
    }
    const color = resolveSessionTimelineColor({
      domain,
      grouping: TimelineGrouping.SessionGroup,
      session: second,
      sessionGroupBy: groupBy,
    });
    expect(color).not.toBeNull();
    expect(barColors(TimelineGrouping.SessionGroup)).toContain(color);
  });

  it("gives each session its owner's bar colour under Session owner", () => {
    const colors = barColors(TimelineGrouping.SessionOwner);
    for (const session of sessionsPanelDetail.sessions) {
      expect(colors).toContain(
        resolveSessionTimelineColor({
          domain,
          grouping: TimelineGrouping.SessionOwner,
          session,
        })
      );
    }
  });

  it("has no single colour under Activity phase, whose bars split by phase", () => {
    if (!first) {
      throw new Error("fixture needs a first session");
    }
    expect(
      resolveSessionTimelineColor({
        domain,
        grouping: TimelineGrouping.ActivityPhase,
        session: first,
      })
    ).toBeNull();
  });
});

describe("softTimelineColor", () => {
  it("reads a token's light variant, mixed lightly as its fallback", () => {
    expect(softTimelineColor("var(--chart-3)")).toBe(
      "var(--chart-3-soft, color-mix(in oklab, var(--chart-3) 18%, var(--card)))"
    );
  });

  it("lightens a mixed colour itself, so the bubble matches its bar", () => {
    expect(
      softTimelineColor(
        "color-mix(in oklch, var(--chart-2) 62%, var(--background))"
      )
    ).toBe(
      "color-mix(in oklab, color-mix(in oklch, var(--chart-2) 62%, var(--background)) 35%, var(--card))"
    );
  });

  it("lightens a plain colour into the card", () => {
    expect(softTimelineColor("#ff0000")).toBe(
      "color-mix(in oklab, #ff0000 35%, var(--card))"
    );
  });
});
