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
import { getStatusColor } from "../../components/detail/agent-tree-utils";
import { STATUS_DOT_TONE } from "../component-meta";

const BELOW_CONTRAST_FLOOR_MESSAGE = /below WCAG threshold/;

const THEMES = [A11yTheme.Light, A11yTheme.Dark] as const;

const DOT_SURFACE = "--card";

describe("Agents status dots (WCAG 2.2 SC 1.4.11)", () => {
  it.each([
    { tone: "new", theme: A11yTheme.Light },
    { tone: "new", theme: A11yTheme.Dark },
    { tone: "active", theme: A11yTheme.Light },
  ] as const)(
    "clears the non-text floor for the $tone dot in $theme",
    ({ tone, theme }) => {
      assertContrastPair({
        background: themeToken(theme, DOT_SURFACE),
        foreground: resolveThemeColor(theme, STATUS_DOT_TONE[tone]),
        label: `"${tone}" status dot on ${DOT_SURFACE} in ${theme}`,
        threshold: ContrastThreshold.NonText,
      });
    }
  );

  const BELOW_FLOOR_TODAY = [
    { tone: "active", theme: A11yTheme.Dark, measured: 2.98 },
  ] as const;

  it.each(BELOW_FLOOR_TODAY)(
    "records the $tone dot in $theme as still below the floor at ~$measured:1",
    ({ tone, theme, measured }) => {
      expect(
        contrastRatio(
          parseCssColor(resolveThemeColor(theme, STATUS_DOT_TONE[tone])),
          parseCssColor(themeToken(theme, DOT_SURFACE))
        )
      ).toBeCloseTo(measured, 1);
      expect(() =>
        assertContrastPair({
          background: themeToken(theme, DOT_SURFACE),
          foreground: resolveThemeColor(theme, STATUS_DOT_TONE[tone]),
          label: `"${tone}" status dot on ${DOT_SURFACE} in ${theme}`,
          threshold: ContrastThreshold.NonText,
        })
      ).toThrow(BELOW_CONTRAST_FLOOR_MESSAGE);
    }
  );

  it("keeps the two dot tones distinguishable from each other, not only from the card", () => {
    for (const theme of THEMES) {
      expect(
        contrastRatio(
          parseCssColor(resolveThemeColor(theme, STATUS_DOT_TONE.active)),
          parseCssColor(resolveThemeColor(theme, STATUS_DOT_TONE.new))
        )
      ).toBeGreaterThan(1.2);
    }
  });
});

describe("Agent tree status markers are theme-invariant", () => {
  const MARKER_STATUSES = [
    "completed",
    "failed",
    "running",
    "awaiting_input",
    "unknown-status",
  ];

  it("paints every marker from a palette class that cannot track the theme", () => {
    const painted = MARKER_STATUSES.map((status) => getStatusColor(status));

    expect(painted.every((cls) => cls.startsWith("bg-"))).toBe(true);
    expect(painted.filter((cls) => cls.includes("var(--"))).toEqual([]);
    expect(new Set(painted).size).toBeGreaterThan(1);
  });
});
