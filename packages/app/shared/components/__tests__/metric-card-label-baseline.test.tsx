import { SummaryCardRow } from "@repo/app/shared/components/summary-card-row";
import { MetricCard } from "@repo/design-system/components/ui/primitives/metric-card";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

const RESERVED_LABEL_HEIGHT_CLASS =
  "[&_[data-slot=card-description]]:min-h-[var(--summary-card-label-min,2rem)]";
const RESERVED_LABEL_LEADING_CLASS =
  "[&_[data-slot=card-description]]:leading-4";
const RESERVED_LABEL_REFLOW_CLASS = "[&_[data-slot=card-description]]:block";
const WRAPPING_LABEL = "cost";
const ONE_LINE_LABEL = "Sessions";
const FIXED_HEIGHT_CLASS_PATTERN = /(?:^|\s)h-\d/;

function labelRegionFor(label: string): HTMLElement {
  const labelNode = screen.getByText(label);
  const region = labelNode.closest<HTMLElement>(
    '[data-slot="card-description"]'
  );
  if (!region) {
    throw new Error(`No MetricCard label region rendered for "${label}"`);
  }
  return region;
}

function stripRowFor(label: string): HTMLElement {
  const row =
    labelRegionFor(label).closest<HTMLElement>(
      '[data-slot="card"]'
    )?.parentElement;
  if (!row) {
    throw new Error(`No summary strip rendered around "${label}"`);
  }
  return row;
}

describe("MetricCard label baseline (ISS-4787)", () => {
  it("reserves a two-line label region on the summary strip that renders the cards", () => {
    render(
      <SummaryCardRow>
        <MetricCard
          detail="in the selected range"
          label={ONE_LINE_LABEL}
          value="1,284"
        />
        <MetricCard
          detail="+$412 if billed to API"
          info={{ what: "What the matched sessions cost." }}
          label={WRAPPING_LABEL}
          value="$19,608"
        />
      </SummaryCardRow>
    );

    const row = stripRowFor(ONE_LINE_LABEL);
    expect(row.className).toContain(RESERVED_LABEL_HEIGHT_CLASS);
    expect(row.className).toContain(RESERVED_LABEL_LEADING_CLASS);
    expect(row.className).toContain(RESERVED_LABEL_REFLOW_CLASS);
    for (const label of [ONE_LINE_LABEL, WRAPPING_LABEL]) {
      expect(labelRegionFor(label).textContent).toContain(label);
    }
    const infoTrigger = screen.getByRole("button", {
      name: `About ${WRAPPING_LABEL}`,
    });
    expect(infoTrigger.className).toContain("h-6");
    expect(infoTrigger.className).toContain("-my-1");
    expect(infoTrigger.className).toContain("items-center");
  });

  it("leaves a card rendered outside a summary strip unreserved", () => {
    render(
      <MetricCard
        className="h-full"
        label={ONE_LINE_LABEL}
        trend="+12%"
        value="1,284"
      />
    );

    const region = labelRegionFor(ONE_LINE_LABEL);
    expect(region.className).not.toContain("min-h-");
    expect(region.className).not.toMatch(FIXED_HEIGHT_CLASS_PATTERN);
  });

  it("keeps the reservation a floor, never a fixed height that would clip a longer label", () => {
    render(
      <SummaryCardRow>
        <MetricCard label={WRAPPING_LABEL} value="$19,608" />
      </SummaryCardRow>
    );

    const row = stripRowFor(WRAPPING_LABEL);
    expect(row.className).not.toContain("max-h-");
    expect(labelRegionFor(WRAPPING_LABEL).className).not.toMatch(
      FIXED_HEIGHT_CLASS_PATTERN
    );
    expect(labelRegionFor(WRAPPING_LABEL).textContent).toContain(
      WRAPPING_LABEL
    );
  });
});
