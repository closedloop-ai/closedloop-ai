import type { RumViewEvent } from "@datadog/browser-rum";
import { SESSIONS_ACTIVE_ROW_REFETCH_INTERVAL_MS } from "@repo/app/agents/lib/sessions-active-refetch";
import { describe, expect, it } from "vitest";
import { scrubDatadogRumEvent } from "@/lib/datadog-rum/config";
import {
  isPollInflatedLoadingTime,
  isPollInflatedLoadingType,
  POLL_INFLATED_LOADING_TIME_FLOOR_MS,
  RUM_POLL_INFLATED_LOAD_ATTRIBUTE,
} from "@/lib/datadog-rum/poll-inflated-load";

const SETTLED_VIEW_LOADING_TIME_NS = 4_930_000_000;
const POLLED_VIEW_LOADING_TIME_NS = 31_870_000_000;
const ISSUES_DETAIL_MEDIAN_LOADING_TIME_NS = 32_100_000_000;

function viewEvent(
  loadingTimeNs: number | undefined,
  loadingTypeField: { loading_type?: RumViewEvent["view"]["loading_type"] } = {
    loading_type: "initial_load",
  }
) {
  return {
    type: "view",
    view: {
      id: "view-id",
      loading_time: loadingTimeNs,
      name: "/[orgSlug]/issues/[slug]",
      ...loadingTypeField,
    },
  };
}

describe("isPollInflatedLoadingTime", () => {
  it("reads its input as nanoseconds, not milliseconds", () => {
    expect(isPollInflatedLoadingTime(30_000)).toBe(false);
  });

  it.each([
    ["the ISS-8794 worked view", POLLED_VIEW_LOADING_TIME_NS],
    [
      "the /issues/[slug] median AC1 names",
      ISSUES_DETAIL_MEDIAN_LOADING_TIME_NS,
    ],
    ["a second poll cycle", 61_850_000_000],
  ])("treats %s as poll-inflated", (_label, loadingTimeNs) => {
    expect(isPollInflatedLoadingTime(loadingTimeNs)).toBe(true);
  });

  it.each([
    ["the same view's real settle point", SETTLED_VIEW_LOADING_TIME_NS],
    ["a slow but sub-poll load", 29_900_000_000],
    ["a fast load", 900_000_000],
  ])("leaves %s alone", (_label, loadingTimeNs) => {
    expect(isPollInflatedLoadingTime(loadingTimeNs)).toBe(false);
  });

  it.each([
    ["absent", undefined],
    ["not a number", Number.NaN],
    ["infinite", Number.POSITIVE_INFINITY],
  ])("does not classify an unusable value (%s)", (_label, loadingTimeNs) => {
    expect(isPollInflatedLoadingTime(loadingTimeNs)).toBe(false);
  });

  it("matches the fleet-wide 30s sessions poll cadence", () => {
    expect(POLL_INFLATED_LOADING_TIME_FLOOR_MS).toBe(
      SESSIONS_ACTIVE_ROW_REFETCH_INTERVAL_MS
    );
  });
});

describe("scrubDatadogRumEvent view tagging", () => {
  it("tags a synthetic initial_load view carrying a poll-inflated loading_time", () => {
    const event = viewEvent(POLLED_VIEW_LOADING_TIME_NS);

    expect(scrubDatadogRumEvent(event as never)).toBe(true);
    expect(event).toMatchObject({
      context: { [RUM_POLL_INFLATED_LOAD_ATTRIBUTE]: true },
    });
  });

  it("tags a settled initial_load view as explicitly not inflated", () => {
    const event = viewEvent(SETTLED_VIEW_LOADING_TIME_NS);

    expect(scrubDatadogRumEvent(event as never)).toBe(true);
    expect(event).toMatchObject({
      context: { [RUM_POLL_INFLATED_LOAD_ATTRIBUTE]: false },
    });
  });

  it("keeps the view's own loading_time so a tagged view stays queryable", () => {
    const event = viewEvent(POLLED_VIEW_LOADING_TIME_NS);

    scrubDatadogRumEvent(event as never);

    expect(event.view.loading_time).toBe(POLLED_VIEW_LOADING_TIME_NS);
  });

  it("preserves context a caller already attached", () => {
    const event = {
      ...viewEvent(POLLED_VIEW_LOADING_TIME_NS),
      context: { range_days: "7" },
    };

    scrubDatadogRumEvent(event as never);

    expect(event.context).toEqual({
      range_days: "7",
      [RUM_POLL_INFLATED_LOAD_ATTRIBUTE]: true,
    });
  });

  it("does not tag a non-view event that spans a poll", () => {
    const event = {
      type: "resource",
      resource: {
        duration: POLLED_VIEW_LOADING_TIME_NS,
        url: "https://api.closedloop.ai/agent-sessions",
      },
      view: {
        id: "view-id",
        referrer: "https://app.closedloop.ai/",
        url: "https://app.closedloop.ai/acme/agent-sessions",
      },
    };

    expect(scrubDatadogRumEvent(event as never)).toBe(true);
    expect(event).not.toHaveProperty("context");
  });

  it("tags a route_change carrying a poll-inflated loading_time", () => {
    const event = viewEvent(POLLED_VIEW_LOADING_TIME_NS, {
      loading_type: "route_change",
    });

    expect(scrubDatadogRumEvent(event as never)).toBe(true);
    expect(event).toMatchObject({
      context: { [RUM_POLL_INFLATED_LOAD_ATTRIBUTE]: true },
    });
  });

  it("tags a route_change below the floor as explicitly not inflated", () => {
    const event = viewEvent(SETTLED_VIEW_LOADING_TIME_NS, {
      loading_type: "route_change",
    });

    expect(scrubDatadogRumEvent(event as never)).toBe(true);
    expect(event).toMatchObject({
      context: { [RUM_POLL_INFLATED_LOAD_ATTRIBUTE]: false },
    });
  });

  it("leaves a route_change with no measured loading_time absent, not tagged false", () => {
    const event = viewEvent(undefined, { loading_type: "route_change" });

    expect(scrubDatadogRumEvent(event as never)).toBe(true);
    expect(event).not.toHaveProperty("context");
  });

  it("keeps evaluated-true, evaluated-false and unusable distinguishable", () => {
    const inflated = viewEvent(POLLED_VIEW_LOADING_TIME_NS);
    const settled = viewEvent(SETTLED_VIEW_LOADING_TIME_NS);
    const impossible = viewEvent(0);

    for (const event of [inflated, settled, impossible]) {
      expect(scrubDatadogRumEvent(event as never)).toBe(true);
    }

    expect(inflated).toMatchObject({
      context: { [RUM_POLL_INFLATED_LOAD_ATTRIBUTE]: true },
    });
    expect(settled).toMatchObject({
      context: { [RUM_POLL_INFLATED_LOAD_ATTRIBUTE]: false },
    });
    expect(impossible).not.toHaveProperty("context");
  });

  it.each([
    ["zero", 0],
    ["negative", -1_000_000],
    ["negative past the floor", -31_870_000_000],
    ["a fraction of a nanosecond", 4_930_000_000.5],
    ["past the safe-integer range", Number.MAX_SAFE_INTEGER + 1],
  ])(
    "leaves an impossible loading_time (%s) absent, not tagged",
    (_label, loadingTimeNs) => {
      const event = viewEvent(loadingTimeNs);

      expect(scrubDatadogRumEvent(event as never)).toBe(true);
      expect(event).not.toHaveProperty("context");
    }
  );

  it.each([
    ["session_renewal", { loading_type: "session_renewal" }],
    ["bf_cache", { loading_type: "bf_cache" }],
    ["a view with no loading_type", {}],
  ] as const)(
    "leaves %s carrying the same loading_time untagged",
    (_label, loadingTypeField) => {
      const event = viewEvent(POLLED_VIEW_LOADING_TIME_NS, loadingTypeField);

      expect(scrubDatadogRumEvent(event as never)).toBe(true);
      expect(event).not.toHaveProperty("context");
    }
  );
});

describe("isPollInflatedLoadingType", () => {
  it.each([
    ["initial_load", true],
    ["route_change", true],
    ["session_renewal", false],
    ["bf_cache", false],
  ] as const)(
    "ratifies the SDK loading type %s as %s",
    (loadingType, ratified) => {
      expect(isPollInflatedLoadingType(loadingType)).toBe(ratified);
    }
  );

  it("does not ratify an absent loading_type", () => {
    expect(isPollInflatedLoadingType(undefined)).toBe(false);
  });

  it("does not ratify a mobile-only loading type", () => {
    expect(isPollInflatedLoadingType("view_controller_display")).toBe(false);
  });
});
