import { TRACE_ROW_SELECTOR } from "../trace-scroll-target.ts";

export const TIMELINE_SCROLLER_SELECTOR = ".sd3-scroll";
export const TIMELINE_STRIP_SELECTOR = ".sd3-bars2-wrap";
export const TIMELINE_MARKER_SELECTOR = ".tl-here";
export const TIMELINE_HERE_SELECTOR = `${TIMELINE_STRIP_SELECTOR} ${TIMELINE_MARKER_SELECTOR}`;
export const TIMELINE_ANCHOR_SELECTOR = TRACE_ROW_SELECTOR;
export const TIMELINE_ACTIVE_ROW_SELECTOR = `${TRACE_ROW_SELECTOR}[data-active="true"]`;
export const TIMELINE_SCALE_TOGGLE_NAME = "Timeline scale";

export const TIMELINE_SCROLL_STEP_PX = 24;

export const TIMELINE_SETTLE_MIN_FRAMES = 3;
export const TIMELINE_SETTLE_MAX_FRAMES = 30;

export type TimelineStepReading = {
  activeRow: string;
  offsetPx: number;
};

export type TimelineStepArgs = {
  activeSelector: string;
  markerSelector: string;
  maxFrames: number;
  minFrames: number;
  scrollTop: number;
  scrollerSelector: string;
  stripSelector: string;
};

export const TIMELINE_STEP_ARGS: Omit<TimelineStepArgs, "scrollTop"> = {
  activeSelector: TIMELINE_ACTIVE_ROW_SELECTOR,
  markerSelector: TIMELINE_MARKER_SELECTOR,
  maxFrames: TIMELINE_SETTLE_MAX_FRAMES,
  minFrames: TIMELINE_SETTLE_MIN_FRAMES,
  scrollerSelector: TIMELINE_SCROLLER_SELECTOR,
  stripSelector: TIMELINE_STRIP_SELECTOR,
};

export function timelineScrollStops(maxScroll: number): number[] {
  const stops: number[] = [];
  for (
    let top = TIMELINE_SCROLL_STEP_PX;
    top < maxScroll;
    top += TIMELINE_SCROLL_STEP_PX
  ) {
    stops.push(top);
  }
  stops.push(maxScroll);
  return stops;
}

export async function readTimelineStep({
  activeSelector,
  markerSelector,
  maxFrames,
  minFrames,
  scrollTop,
  scrollerSelector,
  stripSelector,
}: TimelineStepArgs): Promise<TimelineStepReading> {
  const doc = globalThis.document;
  const scroller = doc.querySelector<HTMLElement>(scrollerSelector);
  if (!scroller) {
    throw new Error("Expected the transcript scroll container");
  }
  scroller.scrollTop = scrollTop;
  const read = (): TimelineStepReading => {
    const strip = doc.querySelector<HTMLElement>(stripSelector);
    const marker = strip?.querySelector<HTMLElement>(markerSelector);
    const activeRow =
      doc
        .querySelector<HTMLElement>(activeSelector)
        ?.getAttribute("data-row") ?? "";
    const rect = marker?.getBoundingClientRect();
    if (!(strip && rect) || (rect.width === 0 && rect.height === 0)) {
      return { activeRow, offsetPx: -1 };
    }
    return {
      activeRow,
      offsetPx: rect.left - strip.getBoundingClientRect().left,
    };
  };
  const nextFrame = () =>
    new Promise<void>((resolve) => {
      requestAnimationFrame(() => resolve());
    });
  let previous = read();
  for (let frame = 0; frame < maxFrames; frame += 1) {
    await nextFrame();
    const current = read();
    const repeated =
      current.activeRow === previous.activeRow &&
      current.offsetPx === previous.offsetPx;
    previous = current;
    if (frame >= minFrames && repeated) {
      return current;
    }
  }
  return previous;
}

export function crossedSubSession(
  activeRows: readonly string[],
  subSessionRow: number
): { sawLowerLater: boolean; stoodOn: number } {
  const stoodOn = activeRows.indexOf(String(subSessionRow));
  const later = activeRows
    .slice(stoodOn + 1)
    .filter((row) => row !== "")
    .map(Number);
  return {
    sawLowerLater: stoodOn >= 0 && later.some((row) => row < subSessionRow),
    stoodOn,
  };
}

export function isAscendingNumeric(values: readonly number[]): boolean {
  return values.every(
    (value, index) => index === 0 || value >= (values[index - 1] ?? value)
  );
}

export function byAscending(left: number, right: number): number {
  return left - right;
}
