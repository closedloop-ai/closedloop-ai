import { SpendOutcome } from "@closedloop-ai/loops-api/insights";
import {
  DONUT_SLICE_TEXTURE_MARK_COLOR,
  isTexturedSlice,
} from "@repo/design-system/components/ui/donut-slice-textures";
import { describe, expect, it } from "vitest";
import {
  A11yTheme,
  ContrastThreshold,
  compositeColorOver,
  contrastRatio,
  resolveThemeColor,
} from "../../../test/a11y/contrast";
import {
  SPEND_OUTCOME_COLORS,
  SPEND_OUTCOME_TEXTURE_MARK_COLORS,
  SPEND_OUTCOME_TEXTURES,
} from "../spend-outcome-palette";

const CARD = "var(--card)";

function renderedSlice(theme: A11yTheme, outcome: SpendOutcome) {
  return compositeColorOver(
    resolveThemeColor(theme, SPEND_OUTCOME_COLORS[outcome]),
    resolveThemeColor(theme, CARD)
  );
}

function markColorFor(outcome: SpendOutcome) {
  return (
    SPEND_OUTCOME_TEXTURE_MARK_COLORS[outcome] ?? DONUT_SLICE_TEXTURE_MARK_COLOR
  );
}

const TEXTURED_OUTCOMES = Object.values(SpendOutcome).filter((outcome) =>
  isTexturedSlice(SPEND_OUTCOME_TEXTURES[outcome])
);

describe("spend-by-outcome texture marks (ISS-5362)", () => {
  it("has a textured bucket to check in the first place", () => {
    expect(TEXTURED_OUTCOMES.length).toBeGreaterThan(0);
    expect(TEXTURED_OUTCOMES).not.toContain(SpendOutcome.Clean);
  });

  it("keeps every mark legible on the slice it is drawn on, in both themes", () => {
    for (const theme of Object.values(A11yTheme)) {
      for (const outcome of TEXTURED_OUTCOMES) {
        const ratio = contrastRatio(
          resolveThemeColor(theme, markColorFor(outcome)),
          renderedSlice(theme, outcome)
        );

        expect(
          ratio,
          `${theme} ${outcome} mark ${markColorFor(outcome)} on its slice`
        ).toBeGreaterThanOrEqual(ContrastThreshold.NonText);
      }
    }
  });

  it("overrides the mark colour exactly where the default would be invisible", () => {
    for (const outcome of TEXTURED_OUTCOMES) {
      for (const theme of Object.values(A11yTheme)) {
        const clearsCardOnItsOwn =
          contrastRatio(
            resolveThemeColor(theme, DONUT_SLICE_TEXTURE_MARK_COLOR),
            renderedSlice(theme, outcome)
          ) >= ContrastThreshold.NonText;

        if (!clearsCardOnItsOwn) {
          expect(
            SPEND_OUTCOME_TEXTURE_MARK_COLORS[outcome],
            `${theme} ${outcome} cannot carry card-coloured marks`
          ).toBeDefined();
        }
      }
    }
  });

  it("adds no override where the default already clears the floor", () => {
    for (const outcome of TEXTURED_OUTCOMES) {
      for (const theme of Object.values(A11yTheme)) {
        expect(
          contrastRatio(
            resolveThemeColor(theme, DONUT_SLICE_TEXTURE_MARK_COLOR),
            renderedSlice(theme, outcome)
          ),
          `${theme} ${outcome} default card mark on its slice`
        ).toBeGreaterThanOrEqual(ContrastThreshold.NonText);
      }

      expect(
        SPEND_OUTCOME_TEXTURE_MARK_COLORS[outcome],
        `${outcome} clears the floor on the default, so it must not override it`
      ).toBeUndefined();
    }
  });

  it("draws every mark in an ACHROMATIC token, so the channel adds no fifth hue", () => {
    for (const theme of Object.values(A11yTheme)) {
      for (const outcome of TEXTURED_OUTCOMES) {
        const { r, g, b } = resolveThemeColor(theme, markColorFor(outcome));
        const spread = Math.max(r, g, b) - Math.min(r, g, b);

        expect(
          spread,
          `${theme} ${outcome} mark ${markColorFor(outcome)} is not neutral`
        ).toBeLessThanOrEqual(NEUTRAL_CHANNEL_SPREAD);
      }
    }
  });
});

const NEUTRAL_CHANNEL_SPREAD = 6;
