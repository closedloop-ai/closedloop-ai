// @vitest-environment jsdom

import { TABLE_PAGE_SIZE_MAX } from "@repo/api/src/types/table-page-size-limits";
import {
  CONTINUOUS_SCROLL_REST_LOOKAHEAD_VIEWPORTS,
  continuousScrollBatchRows,
  continuousScrollPageLimit,
  nearEndOfList,
  ScrollVelocityTracker,
} from "@repo/app/shared/lib/list-near-end";
import { describe, expect, it } from "vitest";

const VIEWPORT = 100;
const PAGE_SIZE = 25;

function scroller(scrollHeight: number, scrollTop: number): HTMLElement {
  const element = globalThis.document.createElement("div");
  Object.defineProperties(element, {
    clientHeight: { configurable: true, value: VIEWPORT },
    scrollHeight: { configurable: true, value: scrollHeight },
  });
  element.scrollTop = scrollTop;
  return element;
}

describe("ISS-14526 continuous-scroll trigger", () => {
  const rest = VIEWPORT * CONTINUOUS_SCROLL_REST_LOOKAHEAD_VIEWPORTS;

  it("asks at rest once the rest lookahead of rows remains, and not before", () => {
    expect(nearEndOfList(scroller(1000, 1000 - VIEWPORT - rest))).toBe(true);
    expect(nearEndOfList(scroller(1000, 1000 - VIEWPORT - rest - 1))).toBe(
      false
    );
  });

  it("asks earlier when a fast scroll's lookahead exceeds the rest lookahead", () => {
    const element = scroller(1000, 1000 - VIEWPORT - rest - 300);
    expect(nearEndOfList(element)).toBe(false);
    expect(nearEndOfList(element, rest + 300)).toBe(true);
    expect(nearEndOfList(element, rest - 50)).toBe(false);
  });

  it("never asks from a scroller with no height", () => {
    const element = globalThis.document.createElement("div");
    expect(nearEndOfList(element, 10_000)).toBe(false);
  });
});

describe("ISS-14526 continuation page size", () => {
  it("reads the page size when nothing or fewer rows are asked", () => {
    expect(continuousScrollPageLimit(PAGE_SIZE, undefined)).toBe(PAGE_SIZE);
    expect(continuousScrollPageLimit(PAGE_SIZE, 4)).toBe(PAGE_SIZE);
  });

  it("reads the rows asked above the page size, unrounded", () => {
    expect(continuousScrollPageLimit(PAGE_SIZE, 120)).toBe(120);
    expect(continuousScrollPageLimit(PAGE_SIZE, 120.2)).toBe(121);
  });

  it("clamps at both ends", () => {
    expect(continuousScrollPageLimit(PAGE_SIZE, 10_000)).toBe(
      TABLE_PAGE_SIZE_MAX
    );
    expect(continuousScrollPageLimit(10_000, undefined)).toBe(
      TABLE_PAGE_SIZE_MAX
    );
    expect(continuousScrollPageLimit(0, undefined)).toBe(1);
    expect(continuousScrollPageLimit(-5, -50)).toBe(1);
    expect(continuousScrollPageLimit(Number.NaN, Number.NaN)).toBe(1);
    expect(continuousScrollPageLimit(PAGE_SIZE, Number.POSITIVE_INFINITY)).toBe(
      PAGE_SIZE
    );
  });
});

describe("ISS-14526 scroll rate", () => {
  it("measures downward speed over the round-trip window and forgets older samples", () => {
    const tracker = new ScrollVelocityTracker();
    tracker.record(0, 0, 400);
    tracker.record(100, 100, 400);
    expect(tracker.pixelsPerSecond(100, 400)).toBe(1000);
    expect(tracker.pixelsPerSecond(600, 400)).toBe(0);
  });

  it("reads no speed before a round trip is measured, or for an upward scroll", () => {
    const tracker = new ScrollVelocityTracker();
    tracker.record(0, 0, null);
    tracker.record(100, 100, null);
    expect(tracker.pixelsPerSecond(100, null)).toBe(0);
    const upward = new ScrollVelocityTracker();
    upward.record(500, 200, 400);
    upward.record(300, 300, 400);
    expect(upward.pixelsPerSecond(300, 400)).toBe(0);
  });

  it("sizes a batch as the rows one round trip scrolls past", () => {
    expect(
      continuousScrollBatchRows({
        pixelsPerSecond: 3000,
        roundTripMs: 400,
        pixelsPerRow: 10,
      })
    ).toBe(120);
    expect(
      continuousScrollBatchRows({
        pixelsPerSecond: 0,
        roundTripMs: 400,
        pixelsPerRow: 10,
      })
    ).toBeUndefined();
    expect(
      continuousScrollBatchRows({
        pixelsPerSecond: 3000,
        roundTripMs: null,
        pixelsPerRow: 10,
      })
    ).toBeUndefined();
    expect(
      continuousScrollBatchRows({
        pixelsPerSecond: 3000,
        roundTripMs: 400,
        pixelsPerRow: 0,
      })
    ).toBeUndefined();
  });
});
