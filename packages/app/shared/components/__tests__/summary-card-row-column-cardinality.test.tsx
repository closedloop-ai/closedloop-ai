import { SummaryCardRow } from "@repo/app/shared/components/summary-card-row";
import { SUMMARY_CARD_MIN_PROPERTY } from "@repo/app/shared/hooks/use-summary-card-columns";
import { MetricCard } from "@repo/design-system/components/ui/primitives/metric-card";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const DEFAULT_DESKTOP_CONTENT_WIDTH = 1112;
const COMFORTABLE_CARD_MIN_WIDTH_PX = 260;
const COMPACT_CARD_MIN_WIDTH_PX = 192;
const FIVE_ACROSS_CONTENT_WIDTH = 1364;
const THREE_PLUS_TWO_CONTENT_WIDTH = 800;
const NARROW_PANE_CONTENT_WIDTH = 512;

const CARD_LABELS = [
  "Sessions",
  "Total Tokens",
  "cost",
  "PRs Shipped",
  "LOC / $",
] as const;

let widthDescriptor: PropertyDescriptor | undefined;

const resizeCallbacks = new Set<() => void>();
let previousResizeObserver: PropertyDescriptor | undefined;

function installCapturingResizeObserver() {
  previousResizeObserver = Object.getOwnPropertyDescriptor(
    globalThis,
    "ResizeObserver"
  );
  class CapturingResizeObserver {
    private readonly notify: () => void;
    constructor(callback: ResizeObserverCallback) {
      this.notify = () => callback([], this as unknown as ResizeObserver);
      resizeCallbacks.add(this.notify);
    }
    observe() {}
    unobserve() {}
    disconnect() {
      resizeCallbacks.delete(this.notify);
    }
  }
  Object.defineProperty(globalThis, "ResizeObserver", {
    configurable: true,
    writable: true,
    value: CapturingResizeObserver as unknown as typeof ResizeObserver,
  });
}

function restoreResizeObserver() {
  resizeCallbacks.clear();
  if (previousResizeObserver) {
    Object.defineProperty(globalThis, "ResizeObserver", previousResizeObserver);
    previousResizeObserver = undefined;
    return;
  }
  Reflect.deleteProperty(globalThis, "ResizeObserver");
}

function triggerResize() {
  act(() => {
    for (const notify of [...resizeCallbacks]) {
      notify();
    }
  });
}

const tierListeners = new Set<() => void>();
let previousMatchMedia: PropertyDescriptor | undefined;
let tierMatches = true;

function installMatchMedia() {
  previousMatchMedia = Object.getOwnPropertyDescriptor(
    globalThis.window,
    "matchMedia"
  );
  Object.defineProperty(globalThis.window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      addEventListener: (_event: string, listener: () => void) => {
        tierListeners.add(listener);
      },
      removeEventListener: (_event: string, listener: () => void) => {
        tierListeners.delete(listener);
      },
      get matches() {
        return tierMatches;
      },
      media: query,
    }),
  });
}

function restoreMatchMedia() {
  tierListeners.clear();
  tierMatches = true;
  if (previousMatchMedia) {
    Object.defineProperty(globalThis.window, "matchMedia", previousMatchMedia);
    previousMatchMedia = undefined;
    return;
  }
  Reflect.deleteProperty(globalThis.window, "matchMedia");
}

function setGridTier(matches: boolean) {
  tierMatches = matches;
  act(() => {
    for (const notify of [...tierListeners]) {
      notify();
    }
  });
}

function stubClientWidth(width: number) {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get: () => width,
  });
}

function AlwaysAvailableCardsStub() {
  return (
    <>
      <MetricCard label={CARD_LABELS[0]} value="1,284" />
      <MetricCard label={CARD_LABELS[1]} value="4.1M" />
      <MetricCard label={CARD_LABELS[2]} value="$19,608" />
    </>
  );
}

function renderStrip({ wrapBelow = true }: { wrapBelow?: boolean } = {}) {
  render(
    <SummaryCardRow wrapBelow={wrapBelow}>
      <AlwaysAvailableCardsStub />
      <MetricCard label={CARD_LABELS[3]} value="37" />
      <MetricCard label={CARD_LABELS[4]} value="12.4" />
    </SummaryCardRow>
  );
}

function stripRow(): HTMLElement {
  const row = screen
    .getByText(CARD_LABELS[0])
    .closest<HTMLElement>('[data-slot="card"]')?.parentElement;
  if (!row) {
    throw new Error("No summary strip rendered");
  }
  return row;
}

beforeEach(() => {
  installCapturingResizeObserver();
  installMatchMedia();
  widthDescriptor = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "clientWidth"
  );
});

afterEach(() => {
  restoreResizeObserver();
  restoreMatchMedia();
  if (widthDescriptor) {
    Object.defineProperty(
      HTMLElement.prototype,
      "clientWidth",
      widthDescriptor
    );
    widthDescriptor = undefined;
    return;
  }
  Reflect.deleteProperty(HTMLElement.prototype, "clientWidth");
});

describe("SummaryCardRow column cardinality (ISS-4966)", () => {
  it("ranks the five-card strip FIVE across at the default desktop window", () => {
    stubClientWidth(DEFAULT_DESKTOP_CONTENT_WIDTH);
    renderStrip();

    expect(stripRow().style.getPropertyValue("grid-template-columns")).toBe(
      "repeat(5, minmax(0, 1fr))"
    );
  });

  it("still closes 3 + 2 at a track too narrow for five at either floor", () => {
    stubClientWidth(THREE_PLUS_TWO_CONTENT_WIDTH);
    renderStrip();

    expect(stripRow().style.getPropertyValue("grid-template-columns")).toBe(
      "repeat(3, minmax(0, 1fr))"
    );
  });

  it("counts the RENDERED cells, not React children", () => {
    stubClientWidth(FIVE_ACROSS_CONTENT_WIDTH);
    renderStrip();

    expect(stripRow().style.getPropertyValue("grid-template-columns")).toBe(
      "repeat(5, minmax(0, 1fr))"
    );
  });

  it("leaves a non-grid row alone — a flex line has no columns", () => {
    stubClientWidth(DEFAULT_DESKTOP_CONTENT_WIDTH);
    renderStrip({ wrapBelow: false });

    const row = stripRow();
    expect(row.style.getPropertyValue("grid-template-columns")).toBe("");
    expect(row.className).toContain("flex");
  });

  it("falls back to the class when the row cannot be measured", () => {
    stubClientWidth(0);
    renderStrip();

    const row = stripRow();
    expect(row.style.getPropertyValue("grid-template-columns")).toBe("");
    expect(row.className).toContain(
      "md:grid-cols-[repeat(auto-fit,minmax(var(--summary-card-min),1fr))]"
    );
  });

  it("falls to ONE column in a narrow pane rather than squeezing two", () => {
    stubClientWidth(NARROW_PANE_CONTENT_WIDTH);
    renderStrip();

    expect(stripRow().style.getPropertyValue("grid-template-columns")).toBe(
      "repeat(1, minmax(0, 1fr))"
    );
  });

  it("hands the layout back to grid-cols-2 below md", () => {
    stubClientWidth(DEFAULT_DESKTOP_CONTENT_WIDTH);
    renderStrip();
    const row = stripRow();
    expect(row.style.getPropertyValue("grid-template-columns")).toBe(
      "repeat(5, minmax(0, 1fr))"
    );

    setGridTier(false);

    expect(row.style.getPropertyValue("grid-template-columns")).toBe("");
    expect(row.className).toContain("grid-cols-2");

    setGridTier(true);
    expect(row.style.getPropertyValue("grid-template-columns")).toBe(
      "repeat(5, minmax(0, 1fr))"
    );
  });

  it("re-ranks AND re-floors when the row is resized across the density tier", () => {
    stubClientWidth(THREE_PLUS_TWO_CONTENT_WIDTH);
    renderStrip();
    const row = stripRow();
    expect(row.style.getPropertyValue("grid-template-columns")).toBe(
      "repeat(3, minmax(0, 1fr))"
    );
    expect(row.style.getPropertyValue(SUMMARY_CARD_MIN_PROPERTY)).toBe(
      `${COMFORTABLE_CARD_MIN_WIDTH_PX}px`
    );

    stubClientWidth(DEFAULT_DESKTOP_CONTENT_WIDTH);
    triggerResize();

    expect(row.style.getPropertyValue("grid-template-columns")).toBe(
      "repeat(5, minmax(0, 1fr))"
    );
    expect(row.style.getPropertyValue(SUMMARY_CARD_MIN_PROPERTY)).toBe(
      `${COMPACT_CARD_MIN_WIDTH_PX}px`
    );
  });

  it("keeps the roomy floor where five cards already fit at it", () => {
    stubClientWidth(FIVE_ACROSS_CONTENT_WIDTH);
    renderStrip();
    const row = stripRow();

    expect(row.style.getPropertyValue("grid-template-columns")).toBe(
      "repeat(5, minmax(0, 1fr))"
    );
    expect(row.style.getPropertyValue(SUMMARY_CARD_MIN_PROPERTY)).toBe(
      `${COMFORTABLE_CARD_MIN_WIDTH_PX}px`
    );
  });
});
