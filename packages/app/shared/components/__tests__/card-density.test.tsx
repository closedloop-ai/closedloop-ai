import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
} from "@repo/design-system/components/ui/card";
import {
  CARD_COMFORTABLE_SLOT_UTILITIES,
  CARD_COMPACT_SLOT_UTILITIES,
  CARD_DENSITY_ATTRIBUTE,
  CARD_DENSITY_VARIANT_CLASS,
  CardDensity,
} from "@repo/design-system/components/ui/card-density";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

function slot(container: HTMLElement, name: string): HTMLElement {
  const el = container.querySelector<HTMLElement>(`[data-slot="${name}"]`);
  if (!el) {
    throw new Error(`No [data-slot="${name}"] rendered`);
  }
  return el;
}

function renderCardFamily() {
  const { container } = render(
    <Card>
      <CardHeader className="border-b">Header</CardHeader>
      <CardContent>Content</CardContent>
      <CardFooter className="border-t">Footer</CardFooter>
    </Card>
  );
  return container;
}

describe("Card comfortable baseline (ISS-5070)", () => {
  it("still ships every utility the compact variant steps down from", () => {
    const container = renderCardFamily();

    const card = slot(container, "card");
    expect(card.className).toContain(CARD_COMFORTABLE_SLOT_UTILITIES.cardGap);
    expect(card.className).toContain(
      CARD_COMFORTABLE_SLOT_UTILITIES.cardPaddingY
    );

    expect(slot(container, "card-header").className).toContain(
      CARD_COMFORTABLE_SLOT_UTILITIES.headerPaddingX
    );
    expect(slot(container, "card-content").className).toContain(
      CARD_COMFORTABLE_SLOT_UTILITIES.contentPaddingX
    );
    expect(slot(container, "card-footer").className).toContain(
      CARD_COMFORTABLE_SLOT_UTILITIES.footerPaddingX
    );
  });

  it("declares a compact step-down that is genuinely smaller on every slot", () => {
    const pairs: [string, string][] = [
      [
        CARD_COMFORTABLE_SLOT_UTILITIES.cardGap,
        CARD_COMPACT_SLOT_UTILITIES.cardGap,
      ],
      [
        CARD_COMFORTABLE_SLOT_UTILITIES.cardPaddingY,
        CARD_COMPACT_SLOT_UTILITIES.cardPaddingY,
      ],
      [
        CARD_COMFORTABLE_SLOT_UTILITIES.headerPaddingX,
        CARD_COMPACT_SLOT_UTILITIES.headerPaddingX,
      ],
      [
        CARD_COMFORTABLE_SLOT_UTILITIES.contentPaddingX,
        CARD_COMPACT_SLOT_UTILITIES.contentPaddingX,
      ],
      [
        CARD_COMFORTABLE_SLOT_UTILITIES.footerPaddingX,
        CARD_COMPACT_SLOT_UTILITIES.footerPaddingX,
      ],
    ];
    for (const [comfortable, compact] of pairs) {
      const comfortableStep = Number(comfortable.split("-").at(-1));
      const compactStep = Number(compact.split("-").at(-1));
      expect(Number.isFinite(comfortableStep)).toBe(true);
      expect(compactStep).toBeLessThan(comfortableStep);
    }
  });
});

describe("Card density variant (ISS-5070)", () => {
  it("self-gates every rule on the compact attribute value", () => {
    const rules = CARD_DENSITY_VARIANT_CLASS.split(" ").filter(Boolean);
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) {
      expect(rule.startsWith(`[&[data-density=${CardDensity.Compact}]_`)).toBe(
        true
      );
    }
  });

  it("covers the footer and bordered-seam slots the inline patch missed (item 1a)", () => {
    expect(CARD_DENSITY_VARIANT_CLASS).toContain(
      `[data-slot=card-footer]]:${CARD_COMPACT_SLOT_UTILITIES.footerPaddingX}`
    );
    expect(CARD_DENSITY_VARIANT_CLASS).toContain(
      `.border-b[data-slot=card-header]]:pb-${CARD_COMPACT_SLOT_UTILITIES.borderedSeamPadding}`
    );
    expect(CARD_DENSITY_VARIANT_CLASS).toContain(
      `.border-t[data-slot=card-footer]]:pt-${CARD_COMPACT_SLOT_UTILITIES.borderedSeamPadding}`
    );
  });

  it("names the attribute hosts set, so the two sides cannot drift", () => {
    expect(CARD_DENSITY_ATTRIBUTE).toBe("data-density");
    expect(CARD_DENSITY_VARIANT_CLASS).toContain(
      `[&[${CARD_DENSITY_ATTRIBUTE}=${CardDensity.Compact}]_`
    );
  });
});
