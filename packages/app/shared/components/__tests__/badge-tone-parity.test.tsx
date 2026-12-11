import { badgeVariants } from "@repo/design-system/components/ui/badge";
import { ToneBadge } from "@repo/design-system/components/ui/primitives/status-badge";
import { ToneLabel } from "@repo/design-system/components/ui/tone-label";
import { TONE } from "@repo/design-system/components/ui/types";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

const SHIPPED_TONE_UTILITIES: Record<string, string[]> = {
  [TONE.DEFAULT]: ["border-input-border", "bg-input", "text-foreground"],
  [TONE.SUCCESS]: ["border-success/25", "bg-success/12", "text-success"],
  [TONE.WARNING]: [
    "border-warning/30",
    "bg-warning/14",
    "text-warning-foreground",
  ],
  [TONE.DANGER]: [
    "border-destructive/25",
    "bg-destructive/12",
    "text-destructive",
  ],
  [TONE.INFO]: ["border-info/25", "bg-info/12", "text-info"],
  [TONE.ACCENT]: ["border-primary/20", "bg-primary/10", "text-primary"],
  [TONE.MUTED]: ["border-border", "bg-muted/70", "text-muted-foreground"],
};

describe("ToneBadge routed through badgeVariants (FEA-4035)", () => {
  for (const [tone, utilities] of Object.entries(SHIPPED_TONE_UTILITIES)) {
    it(`renders the ${tone} tone with the utilities it shipped`, () => {
      render(<ToneBadge label={`${tone} label`} tone={tone as never} />);
      const badge = screen.getByText(`${tone} label`);
      for (const utility of utilities) {
        expect(badge.className).toContain(utility);
      }
    });
  }

  it("keeps the geometry the component owns, not the variant", () => {
    render(<ToneBadge label="geometry" tone={TONE.SUCCESS} />);
    const badge = screen.getByText("geometry");
    for (const utility of ["h-6", "rounded-full", "px-2.5", "font-semibold"]) {
      expect(badge.className).toContain(utility);
    }
  });
});

describe("the ai badge variant (FEA-4035)", () => {
  it("reads the theme's --ai pair, matching the literal it replaces", () => {
    const resolved = badgeVariants({ variant: "ai" });
    for (const utility of ["border-ai/30", "bg-ai/10", "text-ai-foreground"]) {
      expect(resolved).toContain(utility);
    }
  });

  it("gives ToneLabel an ai tone that reads the on-surface token", () => {
    render(<ToneLabel variant="ai">Plan</ToneLabel>);
    expect(screen.getByText("Plan").className).toContain("text-ai-foreground");
  });
});
