import { TABLE_PAGE_SIZE_MAX } from "@repo/api/src/types/table-page-size-limits";

export const CONTINUOUS_SCROLL_REST_LOOKAHEAD_VIEWPORTS = 2;

export function nearEndOfList(element: HTMLElement, lookaheadPx = 0): boolean {
  if (element.clientHeight <= 0) {
    return false;
  }
  const remaining =
    element.scrollHeight - element.scrollTop - element.clientHeight;
  return (
    remaining <=
    Math.max(
      element.clientHeight * CONTINUOUS_SCROLL_REST_LOOKAHEAD_VIEWPORTS,
      lookaheadPx
    )
  );
}

type ScrollSample = { at: number; top: number };

export class ScrollVelocityTracker {
  #samples: ScrollSample[] = [];

  record(top: number, at: number, windowMs: number | null): void {
    this.#samples.push({ top, at });
    this.#prune(at, windowMs);
  }

  pixelsPerSecond(at: number, windowMs: number | null): number {
    this.#prune(at, windowMs);
    const first = this.#samples[0];
    const last = this.#samples.at(-1);
    if (!(first && last) || last.at <= first.at) {
      return 0;
    }
    return Math.max(0, ((last.top - first.top) * 1000) / (last.at - first.at));
  }

  reset(): void {
    this.#samples = [];
  }

  #prune(at: number, windowMs: number | null): void {
    if (windowMs === null || windowMs <= 0) {
      this.#samples = this.#samples.slice(-1);
      return;
    }
    const oldest = at - windowMs;
    const firstKept = this.#samples.findIndex((sample) => sample.at >= oldest);
    this.#samples = firstKept < 0 ? [] : this.#samples.slice(firstKept);
  }
}

export function continuousScrollLookahead(
  pixelsPerSecond: number,
  roundTripMs: number | null
): number {
  if (roundTripMs === null || !Number.isFinite(pixelsPerSecond)) {
    return 0;
  }
  return Math.max(0, (pixelsPerSecond * roundTripMs) / 1000);
}

export function continuousScrollBatchRows({
  pixelsPerSecond,
  roundTripMs,
  pixelsPerRow,
}: {
  pixelsPerSecond: number;
  roundTripMs: number | null;
  pixelsPerRow: number;
}): number | undefined {
  const lookahead = continuousScrollLookahead(pixelsPerSecond, roundTripMs);
  if (!(lookahead > 0 && pixelsPerRow > 0 && Number.isFinite(pixelsPerRow))) {
    return undefined;
  }
  return Math.ceil(lookahead / pixelsPerRow);
}

export function continuousScrollPageLimit(
  pageSize: number,
  rowsAsked: number | undefined
): number {
  const floor = Math.min(
    TABLE_PAGE_SIZE_MAX,
    Math.max(1, Math.floor(finiteOr(pageSize, 1)))
  );
  const asked = Math.ceil(finiteOr(rowsAsked ?? 0, 0));
  return Math.min(TABLE_PAGE_SIZE_MAX, Math.max(floor, asked));
}

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}
