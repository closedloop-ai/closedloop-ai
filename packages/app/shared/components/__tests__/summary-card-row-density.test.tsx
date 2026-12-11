import { SummaryCardRow } from "@repo/app/shared/components/summary-card-row";
import { SUMMARY_CARD_MIN_PROPERTY } from "@repo/app/shared/hooks/use-summary-card-columns";
import {
  CARD_COMPACT_SLOT_UTILITIES,
  CardDensity,
} from "@repo/design-system/components/ui/card-density";
import {
  METRIC_CARD_LABEL_JOIN_SLOT,
  METRIC_CARD_LABEL_TEXT_SLOT,
  MetricCard,
} from "@repo/design-system/components/ui/primitives/metric-card";
import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/**
 * ISS-5068: at the desktop launch width the five Sessions summary cards wrap
 * 3 + 2 instead of forming one rank. Five across at the shipped 260px floor
 * needs `5 * 260 + 4 * 16 = 1364px` of track, and the strip has roughly 1080
 * beside the 16rem rail and the page padding.
 *
 * The fix is NOT a bare shrink of the floor: below 260px the longest label the
 * strips shipped when this was measured ("Non-subscription Cost") took a third
 * line and dropped its value off the rank's shared baseline, which is ISS-4787.
 * So the lower floor is paid for on the INSIDE of the card, a tighter interior
 * that returns 16px of label width at any card width. The two are ONE decision,
 * and that is what these assert: the floor never moves without the interior
 * moving with it. That label has since been shortened, which BUYS slack against
 * both floors and does not license lowering either.
 *
 * The gate retired in ISS-5366; the density is now resolved by the ISS-5149
 * width tier, which reports COMPACT for any row it cannot measure. jsdom has no
 * layout, so every render here lands on that compact path. The COMFORTABLE side
 * of the tier — where the same rules must be present but inert — is asserted in
 * `summary-card-row-density-tier.test.tsx`, which stubs a real track width.
 *
 * jsdom has no layout engine, so what is reachable here is the CONTRACT the row
 * emits, the published floor and the density classes.
 */

const ONE_LINE_LABEL = "Sessions";
const WRAPPING_LABEL = "cost";

const SHIPPED_MIN_WIDTH = "260px";
const DENSE_MIN_WIDTH = "192px";

const COMPACT_RULE_TARGETS = [
  `[data-slot=card]]:${CARD_COMPACT_SLOT_UTILITIES.cardGap}`,
  `[data-slot=card]]:${CARD_COMPACT_SLOT_UTILITIES.cardPaddingY}`,
  `[data-slot=card-content]]:${CARD_COMPACT_SLOT_UTILITIES.contentPaddingX}`,
  `[data-slot=card-header]]:${CARD_COMPACT_SLOT_UTILITIES.headerPaddingX}`,
  `[data-slot=card-footer]]:${CARD_COMPACT_SLOT_UTILITIES.footerPaddingX}`,
  `.border-b[data-slot=card-header]]:pb-${CARD_COMPACT_SLOT_UTILITIES.borderedSeamPadding}`,
  `.border-t[data-slot=card-footer]]:pt-${CARD_COMPACT_SLOT_UTILITIES.borderedSeamPadding}`,
];

const CAPTION_RESERVATION_RULE = `[data-slot=card-content]]:${CARD_COMPACT_SLOT_UTILITIES.contentMinHeight}`;

const LABEL_FLOW_RULES = [
  "[data-slot=card-description]]:block",
  `[data-slot=${METRIC_CARD_LABEL_JOIN_SLOT}]]:inline`,
  `[data-slot=${METRIC_CARD_LABEL_TEXT_SLOT}]]:inline`,
  `[data-slot=${METRIC_CARD_LABEL_JOIN_SLOT}]>button]:ml-0`,
  `[data-slot=${METRIC_CARD_LABEL_JOIN_SLOT}]>button]:align-top`,
];

describe("SummaryCardRow density (ISS-5068)", () => {
  it("lowers the floor and tightens the interior together", () => {
    renderStrip();

    const row = stripRow();
    expect(row.style.getPropertyValue(SUMMARY_CARD_MIN_PROPERTY)).toBe(
      DENSE_MIN_WIDTH
    );
    expect(row.dataset.density).toBe(CardDensity.Compact);
    for (const rule of COMPACT_RULE_TARGETS) {
      expect(row.className).toContain(
        `[&[data-density=${CardDensity.Compact}]_${rule}`
      );
    }
    for (const rule of LABEL_FLOW_RULES) {
      expect(row.className).toContain(`[&_${rule}`);
    }
  });

  it("reserves the caption region, so one wrapped caption cannot retitle the rank's height", () => {
    renderStrip();

    const row = stripRow();
    expect(row.dataset.density).toBe(CardDensity.Compact);
    expect(row.className).toContain(
      `[&[data-density=${CardDensity.Compact}]_${CAPTION_RESERVATION_RULE}`
    );
  });

  it("does not charge the Card primitive, the density is scoped to the strip", () => {
    renderStrip();

    const card = screen
      .getByText(ONE_LINE_LABEL)
      .closest<HTMLElement>('[data-slot="card"]');
    expect(card).not.toBeNull();
    expect(card?.className).not.toContain("py-4");
    expect(card?.className).not.toContain("gap-3");
  });

  it("lets an explicit minWidth win over the resolved density", () => {
    renderStrip({ minWidth: 320 });

    const row = stripRow();
    expect(row.style.getPropertyValue(SUMMARY_CARD_MIN_PROPERTY)).toBe("320px");
    expect(row.dataset.density).toBe(CardDensity.Compact);
  });
});

describe("SummaryCardRow floor moved on a live row (ISS-5068)", () => {
  const LAUNCH_TRACK_WIDTH_PX = 1099;
  const SHIPPED_FLOOR_PX = 260;
  const SHIPPED_TEMPLATE = "repeat(3, minmax(0, 1fr))";
  const DENSE_TEMPLATE = "repeat(5, minmax(0, 1fr))";

  let clientWidthDescriptor: PropertyDescriptor | undefined;
  let matchMediaDescriptor: PropertyDescriptor | undefined;

  beforeEach(() => {
    clientWidthDescriptor = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "clientWidth"
    );
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get: () => LAUNCH_TRACK_WIDTH_PX,
    });
    matchMediaDescriptor = Object.getOwnPropertyDescriptor(
      globalThis.window,
      "matchMedia"
    );
    Object.defineProperty(globalThis.window, "matchMedia", {
      configurable: true,
      value: (query: string): MediaQueryList => ({
        matches: true,
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }),
      writable: true,
    });
  });

  afterEach(() => {
    restoreOwnProperty(
      HTMLElement.prototype,
      "clientWidth",
      clientWidthDescriptor
    );
    restoreOwnProperty(globalThis.window, "matchMedia", matchMediaDescriptor);
  });

  it("re-derives the rank in both directions and returns to the starting count", () => {
    const { rerender } = render(<FloorHarness minWidth={SHIPPED_FLOOR_PX} />);
    const row = stripRow();
    expect(row.style.getPropertyValue("grid-template-columns")).toBe(
      SHIPPED_TEMPLATE
    );

    rerender(<FloorHarness />);
    expect(row.style.getPropertyValue("grid-template-columns")).toBe(
      DENSE_TEMPLATE
    );

    rerender(<FloorHarness minWidth={SHIPPED_FLOOR_PX} />);
    expect(row.style.getPropertyValue("grid-template-columns")).toBe(
      SHIPPED_TEMPLATE
    );
  });

  it("republishes the floor on the same mounted row", () => {
    const { rerender } = render(<FloorHarness minWidth={SHIPPED_FLOOR_PX} />);
    const row = stripRow();

    rerender(<FloorHarness />);
    expect(row.style.getPropertyValue(SUMMARY_CARD_MIN_PROPERTY)).toBe(
      DENSE_MIN_WIDTH
    );

    rerender(<FloorHarness minWidth={SHIPPED_FLOOR_PX} />);
    expect(row.style.getPropertyValue(SUMMARY_CARD_MIN_PROPERTY)).toBe(
      SHIPPED_MIN_WIDTH
    );
  });
});

function renderStrip({ minWidth }: { minWidth?: number } = {}) {
  render(
    <SummaryCardRow minWidth={minWidth} wrapBelow>
      <MetricCard label={ONE_LINE_LABEL} value="1,284" />
      <MetricCard label={WRAPPING_LABEL} value="$19,608" />
    </SummaryCardRow>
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

function restoreOwnProperty(
  target: object,
  key: string,
  descriptor: PropertyDescriptor | undefined
): void {
  if (descriptor) {
    Object.defineProperty(target, key, descriptor);
    return;
  }
  Reflect.deleteProperty(target, key);
}

function FloorHarness({ minWidth }: { minWidth?: number }) {
  return (
    <SummaryCardRow minWidth={minWidth} wrapBelow>
      <MetricCard detail="in range" label={ONE_LINE_LABEL} value="1,284" />
      <MetricCard detail="in range" label="PRs Shipped" value="42" />
      <MetricCard detail="in range" label="LOC / $" value="118" />
      <MetricCard detail="in range" label="Agents" value="7" />
      <MetricCard detail="in range" label={WRAPPING_LABEL} value="$19,608" />
    </SummaryCardRow>
  );
}
