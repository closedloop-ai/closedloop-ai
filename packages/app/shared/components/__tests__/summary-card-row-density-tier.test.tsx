import { SummaryCardRow } from "@repo/app/shared/components/summary-card-row";
import { SUMMARY_CARD_MIN_PROPERTY } from "@repo/app/shared/hooks/use-summary-card-columns";
import {
  CARD_COMPACT_SLOT_UTILITIES,
  CardDensity,
} from "@repo/design-system/components/ui/card-density";
import { MetricCard } from "@repo/design-system/components/ui/primitives/metric-card";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { restoreGridTier, stubGridTier } from "./summary-card-grid-tier-stub";
import {
  restoreTrackStub,
  stubTrackGap,
  stubTrackWidth,
  type TrackStubDescriptors,
} from "./summary-card-track-stub";

const CARD_LABELS = [
  "Sessions",
  "Total Tokens",
  "cost",
  "PRs Shipped",
  "LOC / $",
] as const;

const COMFORTABLE_ONE_RANK_WIDTH = 1364;
const COMPACT_ONE_RANK_WIDTH = 1024;
const LAUNCH_TRACK_WIDTH = 1099;

const PHONE_TRACK_WIDTH = 343;

const ROOMY_PAIRED_TRACK_WIDTH = 552;

const SHIPPED_MIN_WIDTH = "260px";
const DENSE_MIN_WIDTH = "192px";

const COMPACT_ONLY_RULES = [
  `[data-slot=card]]:${CARD_COMPACT_SLOT_UTILITIES.cardPaddingY}`,
  `[data-slot=card-content]]:${CARD_COMPACT_SLOT_UTILITIES.contentMinHeight}`,
];

const LABEL_REFLOW_RULE = "[data-slot=card-description]]:block";

let trackStub: TrackStubDescriptors | undefined;
let gridTierDescriptor: PropertyDescriptor | undefined;

beforeEach(() => {
  gridTierDescriptor = stubGridTier(true);
  trackStub = stubTrackGap();
});

afterEach(() => {
  if (trackStub) {
    restoreTrackStub(trackStub);
    trackStub = undefined;
  }
  restoreGridTier(gridTierDescriptor);
  gridTierDescriptor = undefined;
});

describe("SummaryCardRow density tier (ISS-5149)", () => {
  it("is compact at the measured desktop launch track, floor and attribute together", () => {
    stubTrackWidth(LAUNCH_TRACK_WIDTH);
    renderStrip();

    const row = stripRow();
    expect(row.dataset.density).toBe(CardDensity.Compact);
    expect(row.style.getPropertyValue(SUMMARY_CARD_MIN_PROPERTY)).toBe(
      DENSE_MIN_WIDTH
    );
  });

  it("gives the roomy card back ABOVE the band, where five already fit", () => {
    stubTrackWidth(COMFORTABLE_ONE_RANK_WIDTH);
    renderStrip();

    const row = stripRow();
    expect(row.dataset.density).toBe(CardDensity.Comfortable);
    expect(row.style.getPropertyValue(SUMMARY_CARD_MIN_PROPERTY)).toBe(
      SHIPPED_MIN_WIDTH
    );
  });

  it("keeps every compact rule on the row but INERT at comfortable density", () => {
    stubTrackWidth(COMFORTABLE_ONE_RANK_WIDTH);
    renderStrip();

    const row = stripRow();
    expect(row.dataset.density).toBe(CardDensity.Comfortable);
    for (const rule of COMPACT_ONLY_RULES) {
      expect(row.className).toContain(
        `[&[data-density=${CardDensity.Compact}]_${rule}`
      );
    }
  });

  it("re-flows the label region at comfortable density too, not only compact", () => {
    stubTrackWidth(COMFORTABLE_ONE_RANK_WIDTH);
    renderStrip();

    const row = stripRow();
    expect(row.dataset.density).toBe(CardDensity.Comfortable);
    expect(row.className).toContain(`[&_${LABEL_REFLOW_RULE}`);
    expect(row.className).not.toContain(
      `[&[data-density=${CardDensity.Compact}]_${LABEL_REFLOW_RULE}`
    );
  });

  it("re-flows the label region at compact density as well", () => {
    stubTrackWidth(COMFORTABLE_ONE_RANK_WIDTH - 1);
    renderStrip();

    const row = stripRow();
    expect(row.dataset.density).toBe(CardDensity.Compact);
    expect(row.className).toContain(`[&_${LABEL_REFLOW_RULE}`);
  });

  it("steps to compact one pixel below that width", () => {
    stubTrackWidth(COMFORTABLE_ONE_RANK_WIDTH - 1);
    renderStrip();

    expect(stripRow().dataset.density).toBe(CardDensity.Compact);
  });

  it("gives the roomy card back BELOW the band, where nothing fits either way", () => {
    stubTrackWidth(COMPACT_ONE_RANK_WIDTH - 1);
    renderStrip();

    const row = stripRow();
    expect(row.dataset.density).toBe(CardDensity.Comfortable);
    expect(row.style.getPropertyValue(SUMMARY_CARD_MIN_PROPERTY)).toBe(
      SHIPPED_MIN_WIDTH
    );
  });

  it("holds compact at the last width the tight floor closes the rank", () => {
    stubTrackWidth(COMPACT_ONE_RANK_WIDTH);
    renderStrip();

    expect(stripRow().dataset.density).toBe(CardDensity.Compact);
  });

  it("renders compact before the row has ever been measured", () => {
    renderStrip();

    const row = stripRow();
    expect(row.dataset.density).toBe(CardDensity.Compact);
    expect(row.style.getPropertyValue(SUMMARY_CARD_MIN_PROPERTY)).toBe(
      DENSE_MIN_WIDTH
    );
  });

  describe("below `md`, where the row pins a static two-column grid", () => {
    beforeEach(() => {
      restoreGridTier(gridTierDescriptor);
      gridTierDescriptor = stubGridTier(false);
    });

    it("resolves COMPACT when the pinned cell is under the comfortable floor", () => {
      stubTrackWidth(PHONE_TRACK_WIDTH);
      renderStrip();

      expect(stripRow().dataset.density).toBe(CardDensity.Compact);
    });

    it("still hands the roomy card back when the pinned cell clears the floor", () => {
      stubTrackWidth(ROOMY_PAIRED_TRACK_WIDTH);
      renderStrip();

      expect(stripRow().dataset.density).toBe(CardDensity.Comfortable);
    });

    it("does not ask the fixed-cell question of a non-wrapping row", () => {
      stubTrackWidth(PHONE_TRACK_WIDTH);
      render(
        <SummaryCardRow>
          {CARD_LABELS.map((label) => (
            <MetricCard detail="in range" key={label} label={label} value="1" />
          ))}
        </SummaryCardRow>
      );

      expect(stripRow().dataset.density).toBe(CardDensity.Comfortable);
    });
  });

  describe("a pinned density (ISS-10540)", () => {
    it("wins over a track where the measurement resolves Comfortable — attribute AND floor", () => {
      stubTrackWidth(COMFORTABLE_ONE_RANK_WIDTH);
      renderStrip();
      expect(stripRow().dataset.density).toBe(CardDensity.Comfortable);
      cleanup();

      renderStrip({ density: CardDensity.Compact });

      const row = stripRow();
      expect(row.dataset.density).toBe(CardDensity.Compact);
      expect(row.style.getPropertyValue(SUMMARY_CARD_MIN_PROPERTY)).toBe(
        DENSE_MIN_WIDTH
      );
    });

    it("wins below the band too, where the measurement's deliberate degradation resolves Comfortable", () => {
      stubTrackWidth(COMPACT_ONE_RANK_WIDTH - 1);
      renderStrip({ density: CardDensity.Compact });

      expect(stripRow().dataset.density).toBe(CardDensity.Compact);
    });

    it("wins below `md` on a paired cell that clears the comfortable floor", () => {
      restoreGridTier(gridTierDescriptor);
      gridTierDescriptor = stubGridTier(false);
      stubTrackWidth(ROOMY_PAIRED_TRACK_WIDTH);
      renderStrip({ density: CardDensity.Compact });

      expect(stripRow().dataset.density).toBe(CardDensity.Compact);
    });

    it("skips the measurement entirely rather than resolving a tier it discards", () => {
      stubTrackWidth(LAUNCH_TRACK_WIDTH);
      const measuredObservers = countRowObservers(() => {
        renderStrip();
      });
      expect(stripRow().dataset.density).toBe(CardDensity.Compact);
      cleanup();

      const pinnedObservers = countRowObservers(() => {
        renderStrip({ density: CardDensity.Compact });
      });

      expect(stripRow().dataset.density).toBe(CardDensity.Compact);
      expect(pinnedObservers).toBe(measuredObservers - 1);
    });

    it("still yields the floor to an explicit minWidth", () => {
      stubTrackWidth(COMFORTABLE_ONE_RANK_WIDTH);
      renderStrip({ density: CardDensity.Compact, minWidth: 320 });

      const row = stripRow();
      expect(row.style.getPropertyValue(SUMMARY_CARD_MIN_PROPERTY)).toBe(
        "320px"
      );
      expect(row.dataset.density).toBe(CardDensity.Compact);
    });
  });

  it("keeps an explicit minWidth authoritative over the resolved tier", () => {
    stubTrackWidth(LAUNCH_TRACK_WIDTH);
    renderStrip({ minWidth: 320 });

    const row = stripRow();
    expect(row.style.getPropertyValue(SUMMARY_CARD_MIN_PROPERTY)).toBe("320px");
    expect(row.dataset.density).toBe(CardDensity.Compact);
  });
});

function renderStrip({
  density,
  minWidth,
}: {
  density?: CardDensity;
  minWidth?: number;
} = {}) {
  render(
    <SummaryCardRow density={density} minWidth={minWidth} wrapBelow>
      {CARD_LABELS.map((label) => (
        <MetricCard detail="in range" key={label} label={label} value="1" />
      ))}
    </SummaryCardRow>
  );
}

function stripRow(): HTMLElement {
  const region = screen
    .getByText(CARD_LABELS[0])
    .closest<HTMLElement>('[data-slot="card-description"]');
  const row = region?.closest<HTMLElement>('[data-slot="card"]')?.parentElement;
  if (!row) {
    throw new Error("No summary strip rendered");
  }
  return row;
}

function countRowObservers(run: () => void): number {
  const installed = globalThis.ResizeObserver;
  let observed = 0;
  class CountingResizeObserver extends installed {
    observe(target: Element, options?: ResizeObserverOptions) {
      observed += 1;
      super.observe(target, options);
    }
  }
  globalThis.ResizeObserver = CountingResizeObserver;
  try {
    run();
  } finally {
    globalThis.ResizeObserver = installed;
  }
  return observed;
}
