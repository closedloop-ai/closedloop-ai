import { SpendOutcome } from "@closedloop-ai/loops-api/insights";
import { DONUT_SLICE_SEPARATOR_COLOR } from "@repo/design-system/components/ui/donut-chart";
import { DonutSliceTexture } from "@repo/design-system/components/ui/donut-slice-textures";
import { ACTIVITY_HEATMAP_EMPTY_LEVEL_COLOR } from "@repo/design-system/components/ui/primitives/activity-heatmap-colors";
import { describe, expect, it } from "vitest";
import {
  A11yTheme,
  assertContrastPair,
  ContrastThreshold,
  contrastRatio,
  parseCssColor,
} from "../../../test/a11y/contrast";
import {
  resolveThemeColor,
  themeToken,
} from "../../../test/a11y/theme-tokens.node";
import { spendByOutcomeFixture } from "../../components/insights-section-fixtures";
import {
  SPEND_OUTCOME_COLORS,
  SPEND_OUTCOME_TEXTURES,
} from "../spend-outcome-palette";
import { getTile } from "../tile-catalog";

const A11Y_THEMES = [A11yTheme.Light, A11yTheme.Dark] as const;

const BELOW_CONTRAST_FLOOR_MESSAGE = /below WCAG threshold/;

const BARE_TOKEN_REFERENCE = /^var\(--[a-z0-9-]+\)$/;

describe("spend-by-outcome slice colours", () => {
  const SURFACE_TOKENS = ["var(--muted)", "var(--card)", "var(--background)"];

  it("never paints an outcome slice with a surface token", () => {
    for (const color of Object.values(SPEND_OUTCOME_COLORS)) {
      expect(SURFACE_TOKENS).not.toContain(color);
    }
  });

  it.each(A11Y_THEMES)(
    "clears the non-text contrast floor against the card in %s",
    (theme) => {
      const card = themeToken(theme, "--card");
      for (const [outcome, color] of Object.entries(SPEND_OUTCOME_COLORS)) {
        assertContrastPair({
          background: card,
          foreground: resolveThemeColor(theme, color),
          label: `spend-outcome "${outcome}" slice on --card in ${theme}`,
          threshold: ContrastThreshold.NonText,
        });
      }
    }
  );

  const FAILED_FLOOR_HISTORICALLY = [
    { color: "var(--muted)", theme: A11yTheme.Light },
    { color: "var(--muted)", theme: A11yTheme.Dark },
    {
      color: "color-mix(in oklab, var(--muted-foreground) 45%, transparent)",
      theme: A11yTheme.Light,
    },
    {
      color: "color-mix(in oklab, var(--muted-foreground) 45%, transparent)",
      theme: A11yTheme.Dark,
    },
    { color: "var(--chart-4)", theme: A11yTheme.Light },
    { color: "var(--chart-3)", theme: A11yTheme.Light },
  ];

  it.each(FAILED_FLOOR_HISTORICALLY)(
    "rejects $color as a slice colour in $theme",
    ({ color, theme }) => {
      expect(() =>
        assertContrastPair({
          background: themeToken(theme, "--card"),
          foreground: resolveThemeColor(theme, color),
          label: `${color} in ${theme}`,
          threshold: ContrastThreshold.NonText,
        })
      ).toThrow(BELOW_CONTRAST_FLOOR_MESSAGE);
    }
  );

  it("never reuses the activity heatmap's empty-cell colour", () => {
    for (const color of Object.values(SPEND_OUTCOME_COLORS)) {
      expect(color).not.toBe(ACTIVITY_HEATMAP_EMPTY_LEVEL_COLOR);
    }
  });

  it("keeps exactly one bucket in the muted-foreground family", () => {
    const greys = Object.values(SPEND_OUTCOME_COLORS).filter((color) =>
      color.includes("--muted-foreground")
    );
    expect(greys).toHaveLength(1);
  });

  it("keeps not-recorded distinguishable from still-running", () => {
    expect(SPEND_OUTCOME_COLORS[SpendOutcome.Unknown]).not.toBe(
      SPEND_OUTCOME_COLORS[SpendOutcome.Running]
    );
  });

  it("gives every outcome bucket its own colour", () => {
    const colors = Object.values(SPEND_OUTCOME_COLORS);
    expect(new Set(colors).size).toBe(colors.length);
  });

  it("paints every bucket with a bare theme token, never a hand-mixed value", () => {
    for (const [outcome, color] of Object.entries(SPEND_OUTCOME_COLORS)) {
      expect(
        color,
        `spend-outcome "${outcome}" must be a bare var(--token)`
      ).toMatch(BARE_TOKEN_REFERENCE);
    }
  });
});

describe("spend-by-outcome slice adjacency", () => {
  function sliceRgb(theme: A11yTheme, color: string) {
    return parseCssColor(resolveThemeColor(theme, color));
  }

  it.each(A11Y_THEMES)(
    "cannot separate any slice pair by colour alone in %s",
    (theme) => {
      const colors = Object.values(SPEND_OUTCOME_COLORS);
      const pairRatios: number[] = [];
      for (let i = 0; i < colors.length; i++) {
        for (let j = i + 1; j < colors.length; j++) {
          pairRatios.push(
            contrastRatio(
              sliceRgb(theme, colors[i]),
              sliceRgb(theme, colors[j])
            )
          );
        }
      }

      expect(pairRatios).toHaveLength(6);
      expect(Math.max(...pairRatios)).toBeLessThan(ContrastThreshold.NonText);
    }
  );

  it("separates slices with the token every slice already clears", () => {
    expect(DONUT_SLICE_SEPARATOR_COLOR).toBe("var(--card)");

    for (const theme of A11Y_THEMES) {
      for (const [outcome, color] of Object.entries(SPEND_OUTCOME_COLORS)) {
        assertContrastPair({
          background: resolveThemeColor(theme, DONUT_SLICE_SEPARATOR_COLOR),
          foreground: resolveThemeColor(theme, color),
          label: `spend-outcome "${outcome}" against the slice separator in ${theme}`,
          threshold: ContrastThreshold.NonText,
        });
      }
    }
  });
});

describe("spend-by-outcome story fixture", () => {
  const MIN_UNKNOWN_SHARE = 0.2;

  it("gives not-recorded a share large enough for a bad slice to be obvious", () => {
    const total = spendByOutcomeFixture.reduce(
      (sum, bucket) => sum + bucket.value,
      0
    );
    const unknown = spendByOutcomeFixture.find(
      (bucket) => bucket.key === SpendOutcome.Unknown
    );

    expect(unknown).toBeDefined();
    expect(total).toBeGreaterThan(0);
    expect(unknown!.value / total).toBeGreaterThanOrEqual(MIN_UNKNOWN_SHARE);
  });

  it("ranks not-recorded among the two largest buckets", () => {
    const byValueDesc = [...spendByOutcomeFixture].sort(
      (a, b) => b.value - a.value
    );
    expect(byValueDesc.slice(0, 2).map((bucket) => bucket.key)).toContain(
      SpendOutcome.Unknown
    );
  });

  it("still covers every outcome the colour map paints", () => {
    const fixtureKeys = spendByOutcomeFixture.map((bucket) => bucket.key);
    for (const outcome of Object.keys(SPEND_OUTCOME_COLORS)) {
      expect(fixtureKeys).toContain(outcome);
    }
  });
});

describe("spend-by-outcome slice textures", () => {
  it("gives every outcome bucket a texture", () => {
    for (const outcome of Object.values(SpendOutcome)) {
      expect(SPEND_OUTCOME_TEXTURES[outcome]).toBeDefined();
    }
  });

  it("gives every outcome bucket a DISTINCT texture", () => {
    const textures = Object.values(SPEND_OUTCOME_TEXTURES);
    expect(new Set(textures).size).toBe(textures.length);
  });

  it("leaves exactly one bucket solid, and makes it the usually-dominant one", () => {
    const solid = Object.entries(SPEND_OUTCOME_TEXTURES).filter(
      ([, texture]) => texture === DonutSliceTexture.Solid
    );

    expect(solid).toEqual([[SpendOutcome.Clean, DonutSliceTexture.Solid]]);
  });

  it("wires the textures onto the donut tile that renders the ring", () => {
    expect(getTile("chart:spendByOutcome:donut")?.textureByKey).toBe(
      SPEND_OUTCOME_TEXTURES
    );
  });

  it("does not texture the category-bar tile", () => {
    expect(getTile("chart:spendByOutcome")?.textureByKey).toBeUndefined();
  });
});
