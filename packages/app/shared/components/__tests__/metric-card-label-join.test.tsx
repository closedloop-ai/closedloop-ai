import { SummaryCardRow } from "@repo/app/shared/components/summary-card-row";
import {
  METRIC_CARD_LABEL_JOIN_SLOT,
  METRIC_CARD_LABEL_TEXT_SLOT,
  MetricCard,
} from "@repo/design-system/components/ui/primitives/metric-card";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

const WRAPPING_LABEL = "cost";
const ONE_LINE_LABEL = "Sessions";
const INFO = { what: "Spend not covered by a Claude subscription." };

function joinSlot(): HTMLElement {
  const node = document.querySelector<HTMLElement>(
    `[data-slot="${METRIC_CARD_LABEL_JOIN_SLOT}"]`
  );
  if (!node) {
    throw new Error("MetricCard rendered no label-join slot");
  }
  return node;
}

function textSlot(): HTMLElement {
  const node = document.querySelector<HTMLElement>(
    `[data-slot="${METRIC_CARD_LABEL_TEXT_SLOT}"]`
  );
  if (!node) {
    throw new Error("MetricCard rendered no label-text slot");
  }
  return node;
}

describe("MetricCard label/trigger nowrap island (ISS-5070 item 5)", () => {
  it("puts the label and the trigger in one nowrap unit, with the label wrapping inside it", () => {
    render(<MetricCard info={INFO} label={WRAPPING_LABEL} value="$19,608" />);

    const join = joinSlot();
    const text = textSlot();
    const trigger = screen.getByRole("button", {
      name: `About ${WRAPPING_LABEL}`,
    });

    expect(join.className).toContain("whitespace-nowrap");
    expect(join).toContainElement(text);
    expect(join).toContainElement(trigger);

    expect(text.className).toContain("whitespace-normal");
    expect(text).not.toContainElement(trigger);

    expect(trigger.parentElement).toBe(join);
  });

  it("keeps the label a single text node so text queries still match it", () => {
    render(<MetricCard info={INFO} label={WRAPPING_LABEL} value="$19,608" />);

    expect(screen.getByText(WRAPPING_LABEL)).toBe(textSlot());
  });

  it("is inert for a consumer that keeps the flex label row", () => {
    render(
      <MetricCard
        className="h-full"
        info={INFO}
        label={WRAPPING_LABEL}
        value="$19,608"
      />
    );

    expect(joinSlot().className).toContain("contents");
    expect(textSlot().className).toContain("contents");
    const region = textSlot().closest('[data-slot="card-description"]');
    expect(region?.className).toContain("flex");
    expect(region?.className).toContain("gap-1.5");
  });

  it("renders no island at all for a card without an info trigger", () => {
    render(<MetricCard label={ONE_LINE_LABEL} value="1,284" />);

    expect(
      document.querySelector(`[data-slot="${METRIC_CARD_LABEL_JOIN_SLOT}"]`)
    ).toBeNull();
    expect(screen.getByText(ONE_LINE_LABEL)).toBeInTheDocument();
  });

  it("is opted into by the strip, which flips both spans to inline", () => {
    render(
      <SummaryCardRow>
        <MetricCard info={INFO} label={WRAPPING_LABEL} value="$19,608" />
      </SummaryCardRow>
    );

    const row = textSlot().closest('[data-slot="card"]')?.parentElement;
    expect(row).toBeTruthy();
    const className = row?.className ?? "";
    expect(className).toContain("[&_[data-slot=card-description]]:block");
    expect(className).toContain(
      `[&_[data-slot=${METRIC_CARD_LABEL_JOIN_SLOT}]]:inline`
    );
    expect(className).toContain(
      `[&_[data-slot=${METRIC_CARD_LABEL_TEXT_SLOT}]]:inline`
    );
    expect(className).toContain(
      `[&_[data-slot=${METRIC_CARD_LABEL_JOIN_SLOT}]>button]:ml-0`
    );
    expect(className).toContain(
      `[&_[data-slot=${METRIC_CARD_LABEL_JOIN_SLOT}]>button]:align-top`
    );
  });
});
