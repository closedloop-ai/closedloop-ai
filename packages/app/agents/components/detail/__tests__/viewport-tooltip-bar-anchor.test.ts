import { describe, expect, it } from "vitest";
import { getTimelineTooltipAnchor } from "../viewport-tooltip";

const STRIP_TOP = 100;
const STRIP_PADDING_TOP = 15;
const CONTENT_TOP = STRIP_TOP + STRIP_PADDING_TOP;
const COLUMN_FLOOR = 177;

function stubRect(element: HTMLElement, top: number, bottom: number): void {
  element.getBoundingClientRect = () =>
    ({
      bottom,
      height: bottom - top,
      left: 10,
      right: 22,
      top,
      width: 12,
      x: 10,
      y: top,
      toJSON: () => ({}),
    }) as DOMRect;
}

function mountBar(className: string, barTop: number): HTMLElement {
  const strip = document.createElement("div");
  strip.style.paddingTop = `${STRIP_PADDING_TOP}px`;
  stubRect(strip, STRIP_TOP, COLUMN_FLOOR + 1);

  const bar = document.createElement("button");
  bar.className = className;
  stubRect(bar, barTop, COLUMN_FLOOR);
  strip.append(bar);
  document.body.append(strip);
  return bar;
}

describe("getTimelineTooltipAnchor", () => {
  it("extends a short .reach bar's anchor up to the outlined column", () => {
    const bar = mountBar("sd3-bar2 reach", COLUMN_FLOOR - 6);
    const anchor = getTimelineTooltipAnchor(bar);

    expect(anchor.top).toBe(CONTENT_TOP);
    expect(anchor.height).toBe(COLUMN_FLOOR - CONTENT_TOP);
    expect(anchor.bottom).toBe(COLUMN_FLOOR);
    expect(anchor.left).toBe(10);
    expect(anchor.width).toBe(12);
  });

  it("leaves a bar without .reach on its own rect", () => {
    const bar = mountBar("sd3-bar2", COLUMN_FLOOR - 6);
    const anchor = getTimelineTooltipAnchor(bar);

    expect(anchor.top).toBe(COLUMN_FLOOR - 6);
    expect(anchor.height).toBe(6);
  });

  it("never shrinks a bar already taller than the reach box", () => {
    const bar = mountBar("sd3-bar2 reach", CONTENT_TOP - 20);
    const anchor = getTimelineTooltipAnchor(bar);

    expect(anchor.top).toBe(CONTENT_TOP - 20);
    expect(anchor.height).toBe(COLUMN_FLOOR - (CONTENT_TOP - 20));
  });

  it("falls back to the bar rect when the strip reports no layout", () => {
    const bar = document.createElement("button");
    bar.className = "sd3-bar2 reach";
    stubRect(bar, COLUMN_FLOOR - 6, COLUMN_FLOOR);
    const orphanStrip = document.createElement("div");
    stubRect(orphanStrip, 0, 0);
    orphanStrip.append(bar);

    expect(getTimelineTooltipAnchor(bar).top).toBe(COLUMN_FLOOR - 6);
  });
});
