import { describe, expect, it } from "vitest";
import { A11yTheme, contrastRatio, parseCssColor } from "./contrast";
import {
  CONTRAST_PAIRS,
  Enforcement,
  measureTheme,
} from "./theme-contrast-pairs.node";
import { themeToken } from "./theme-tokens.node";

const EXPECTED_PAIR_COUNT = 120;
const RATIO_TOLERANCE = 0.05;
const BUTTON_FOCUS_RING_ID = /^button \w+ focus ring on /;
const BADGE_FOCUS_RING_ID = /^badge \w+ focus ring on /;
const INVALID_FOCUS_RING_ID = /^invalid focus ring on /;
const HAND_ROLLED_FOCUS_RECIPE_ID =
  /^(chip recipe|focus-within frame) focus ring on /;

const LIGHT_REQUIRED_FAILURES: Readonly<Record<string, number>> = {
  "badge destructive text": 4.06,
  "alert destructive title": 3.91,
  "alert destructive description": 3.55,
  "badge error text": 3.33,
  "badge success text": 2.82,
  "badge info text": 3.32,
  "link on background": 1.74,
  "link on card": 1.74,
  "alert error title": 3.33,
  "alert error description": 3.06,
  "agents active dot at pulse trough on background": 1.99,
  "agents active dot at pulse trough on card": 1.99,
  "agents new dot at pulse trough on background": 1.64,
  "agents new dot at pulse trough on card": 1.64,
  "input border on background": 1.21,
  "input border on card": 1.21,
  "inline edit feedback on background": 3.92,
};

const LIGHT_INFORMATIONAL_FAILURES: Readonly<Record<string, number>> = {
  "success dot in pill": 2.82,
};

const DARK_REQUIRED_FAILURES: Readonly<Record<string, number>> = {
  "badge error text": 3.52,
  "alert destructive title": 3.89,
  "alert destructive description": 3.36,
  "badge info text": 2.89,
  "badge accent text": 2.74,
  "alert error title": 3.52,
  "alert error description": 3.09,
  "agents active dot at pulse trough on background": 1.59,
  "agents active dot at pulse trough on card": 1.57,
  "agents new dot at pulse trough on background": 2.19,
  "agents new dot at pulse trough on card": 2.16,
  "input border on background": 1.25,
  "input border on card": 1.24,
  "inline edit feedback on background": 4.07,
};

const DARK_INFORMATIONAL_FAILURES: Readonly<Record<string, number>> = {
  "info dot in pill": 2.89,
  "accent dot in pill": 2.74,
};

const THEME_BASELINES = [
  {
    theme: A11yTheme.Light,
    required: LIGHT_REQUIRED_FAILURES,
    informational: LIGHT_INFORMATIONAL_FAILURES,
  },
  {
    theme: A11yTheme.Dark,
    required: DARK_REQUIRED_FAILURES,
    informational: DARK_INFORMATIONAL_FAILURES,
  },
] as const;

function failingIds(
  theme: A11yTheme,
  enforcement: Enforcement
): readonly string[] {
  return measureTheme(theme, CONTRAST_PAIRS)
    .filter(
      (measurement) =>
        !measurement.passes && measurement.enforcement === enforcement
    )
    .map((measurement) => measurement.id)
    .sort();
}

describe("theme contrast measurement", () => {
  it("rests on a luminance implementation that reproduces a published ratio", () => {
    expect(
      contrastRatio(parseCssColor("#767676"), parseCssColor("#ffffff"))
    ).toBeCloseTo(4.54, 2);
    expect(
      contrastRatio(parseCssColor("#000000"), parseCssColor("#ffffff"))
    ).toBeCloseTo(21, 5);
  });

  it("reads both theme blocks out of the stylesheet", () => {
    expect(themeToken(A11yTheme.Light, "--background")).toBe(
      "oklch(0.989 0 0)"
    );
    expect(themeToken(A11yTheme.Dark, "--background")).toBe(
      "oklch(0.24 0.005 270)"
    );
  });

  it.each(THEME_BASELINES)("measures every $theme-theme pair", ({ theme }) => {
    const measurements = measureTheme(theme, CONTRAST_PAIRS);
    expect(measurements).toHaveLength(EXPECTED_PAIR_COUNT);
    for (const measurement of measurements) {
      expect(Number.isFinite(measurement.ratio)).toBe(true);
      expect(measurement.ratio).toBeGreaterThanOrEqual(1);
    }
  });

  it.each(THEME_BASELINES)(
    "reports exactly the recorded $theme-theme conformance failures",
    ({ theme, required }) => {
      expect(failingIds(theme, Enforcement.Required)).toEqual(
        Object.keys(required).sort()
      );
    }
  );

  it.each(THEME_BASELINES)(
    "reports exactly the recorded $theme-theme informational failures",
    ({ theme, informational }) => {
      expect(failingIds(theme, Enforcement.Informational)).toEqual(
        Object.keys(informational).sort()
      );
    }
  );

  it.each(THEME_BASELINES)(
    "holds each recorded $theme-theme failure at its measured ratio",
    ({ theme, required, informational }) => {
      const measurements = measureTheme(theme, CONTRAST_PAIRS);
      for (const [id, expected] of Object.entries({
        ...required,
        ...informational,
      })) {
        const measurement = measurements.find((entry) => entry.id === id);
        expect(measurement, `no pair named "${id}"`).toBeDefined();
        expect(measurement?.ratio).toBeGreaterThan(expected - RATIO_TOLERANCE);
        expect(measurement?.ratio).toBeLessThan(expected + RATIO_TOLERANCE);
      }
    }
  );

  it.each(THEME_BASELINES)(
    "gives every DS Button variant a $theme-theme focus ring of at least 3:1",
    ({ theme }) => {
      const rings = measureTheme(theme, CONTRAST_PAIRS).filter((measurement) =>
        BUTTON_FOCUS_RING_ID.test(measurement.id)
      );
      expect(rings).toHaveLength(21);
      for (const ring of rings) {
        expect(ring.ratio, ring.id).toBeGreaterThanOrEqual(3);
      }
    }
  );

  it.each(THEME_BASELINES)(
    "gives every DS Badge variant a $theme-theme focus ring of at least 3:1",
    ({ theme }) => {
      const rings = measureTheme(theme, CONTRAST_PAIRS).filter((measurement) =>
        BADGE_FOCUS_RING_ID.test(measurement.id)
      );
      expect(rings).toHaveLength(36);
      for (const ring of rings) {
        expect(ring.ratio, ring.id).toBeGreaterThanOrEqual(3);
      }
    }
  );

  it.each(THEME_BASELINES)(
    "gives a focused invalid field a $theme-theme ring of at least 3:1",
    ({ theme }) => {
      const rings = measureTheme(theme, CONTRAST_PAIRS).filter((measurement) =>
        INVALID_FOCUS_RING_ID.test(measurement.id)
      );
      expect(rings).toHaveLength(2);
      for (const ring of rings) {
        expect(ring.ratio, ring.id).toBeGreaterThanOrEqual(3);
      }
    }
  );

  it.each(THEME_BASELINES)(
    "gives the shared hand-rolled focus recipes a $theme-theme focus ring of at least 3:1",
    ({ theme }) => {
      const rings = measureTheme(theme, CONTRAST_PAIRS).filter((measurement) =>
        HAND_ROLLED_FOCUS_RECIPE_ID.test(measurement.id)
      );
      expect(rings).toHaveLength(6);
      for (const ring of rings) {
        expect(ring.ratio, ring.id).toBeGreaterThanOrEqual(3);
      }
    }
  );

  it("finds different failures in the two themes", () => {
    expect(Object.keys(LIGHT_REQUIRED_FAILURES).sort()).not.toEqual(
      Object.keys(DARK_REQUIRED_FAILURES).sort()
    );
  });
});
