import { SummaryCardRow } from "@repo/app/shared/components/summary-card-row";
import { SUMMARY_CARD_LABEL_MIN_PROPERTY } from "@repo/app/shared/hooks/use-summary-label-baseline";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { MetricCard } from "@repo/design-system/components/ui/primitives/metric-card";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ONE_LINE_LABEL = "Sessions";
const WRAPPING_LABEL = "cost";
const DERIVED_FLOOR_CLASS =
  "[&_[data-slot=card-description]]:min-h-[var(--summary-card-label-min,2rem)]";

const labelHeightsPx = new Map<string, number>();
let rectSpy: ReturnType<typeof vi.spyOn> | null = null;

function stubLabelHeights(heights: Record<string, number>) {
  labelHeightsPx.clear();
  for (const [label, height] of Object.entries(heights)) {
    labelHeightsPx.set(label, height);
  }
  rectSpy ??= vi
    .spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockImplementation(function boundingRect(this: HTMLElement) {
      const text = this.textContent ?? "";
      const match = [...labelHeightsPx.entries()].find(
        ([label]) =>
          this.matches('[data-slot="card-description"]') && text.includes(label)
      );
      return { height: match?.[1] ?? 0, width: 0 } as DOMRect;
    });
}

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

function renderStrip() {
  render(
    <AppCoreStoryProviders enabledFlags={[]}>
      <SummaryCardRow wrapBelow>
        <MetricCard label={ONE_LINE_LABEL} value="1,284" />
        <MetricCard label={WRAPPING_LABEL} value="$19,608" />
      </SummaryCardRow>
    </AppCoreStoryProviders>
  );
}

function stripRow(): HTMLElement {
  const region = screen
    .getByText(ONE_LINE_LABEL)
    .closest<HTMLElement>('[data-slot="card-description"]');
  const row = region?.closest<HTMLElement>('[data-slot="card"]')?.parentElement;
  if (!row) {
    throw new Error("No summary strip rendered");
  }
  return row;
}

beforeEach(() => {
  installCapturingResizeObserver();
});

afterEach(() => {
  restoreResizeObserver();
  rectSpy?.mockRestore();
  rectSpy = null;
  labelHeightsPx.clear();
});

describe("SummaryCardRow label baseline (ISS-4887, un-gated by ISS-5062)", () => {
  it("derives the reservation with NO flag provider seeding it (ISS-5062)", () => {
    stubLabelHeights({ [ONE_LINE_LABEL]: 16, [WRAPPING_LABEL]: 48 });
    renderStrip();

    const row = stripRow();
    expect(row.className).toContain(DERIVED_FLOOR_CLASS);
    expect(row.className).not.toContain(
      "[&_[data-slot=card-description]]:min-h-8"
    );
    expect(row.style.getPropertyValue(SUMMARY_CARD_LABEL_MIN_PROPERTY)).toBe(
      "48px"
    );
  });

  it("reserves the TALLEST label actually rendered, not a line count", () => {
    stubLabelHeights({ [ONE_LINE_LABEL]: 16, [WRAPPING_LABEL]: 48 });
    renderStrip();

    expect(
      stripRow().style.getPropertyValue(SUMMARY_CARD_LABEL_MIN_PROPERTY)
    ).toBe("48px");
  });

  it("reserves LESS than two lines when every label fits on one", () => {
    stubLabelHeights({ [ONE_LINE_LABEL]: 16, [WRAPPING_LABEL]: 16 });
    renderStrip();

    expect(
      stripRow().style.getPropertyValue(SUMMARY_CARD_LABEL_MIN_PROPERTY)
    ).toBe("16px");
  });

  it("SHRINKS the reservation when a label unwraps — it does not ratchet", () => {
    stubLabelHeights({ [ONE_LINE_LABEL]: 16, [WRAPPING_LABEL]: 48 });
    renderStrip();
    const row = stripRow();
    expect(row.style.getPropertyValue(SUMMARY_CARD_LABEL_MIN_PROPERTY)).toBe(
      "48px"
    );

    stubLabelHeights({ [ONE_LINE_LABEL]: 16, [WRAPPING_LABEL]: 16 });
    triggerResize();

    expect(row.style.getPropertyValue(SUMMARY_CARD_LABEL_MIN_PROPERTY)).toBe(
      "16px"
    );
  });

  it("falls back to the shipped two-line floor when nothing measures", () => {
    stubLabelHeights({});
    renderStrip();

    const row = stripRow();
    expect(row.style.getPropertyValue(SUMMARY_CARD_LABEL_MIN_PROPERTY)).toBe(
      ""
    );
    expect(row.className).toContain("2rem");
  });
});
