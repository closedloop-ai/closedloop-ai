import { describe, expect, it } from "vitest";
import {
  assertContrastPair,
  ColorVisionDeficiency,
  ContrastThreshold,
  contrastRatio,
  parseCssColor,
  resolveCompositedBackground,
  simulateColorVisionDeficiency,
} from "./contrast";

const SYNTHETIC_REGRESSION_ERROR_PATTERN =
  /synthetic regression contrast .* below WCAG threshold/;
const TRANSLUCENT_REGRESSION_ERROR_PATTERN =
  /translucent background regression contrast/;

describe("a11y contrast helper", () => {
  it("accepts readable foreground and background pairs", () => {
    expect(
      contrastRatio(parseCssColor("#111827"), parseCssColor("#ffffff"))
    ).toBeGreaterThanOrEqual(ContrastThreshold.NormalText);
    expect(() =>
      assertContrastPair({
        background: "rgb(255, 255, 255)",
        foreground: "rgb(17, 24, 39)",
        label: "readable text",
      })
    ).not.toThrow();
  });

  it("rejects the required synthetic low-contrast regression fixture", () => {
    expect(() =>
      assertContrastPair({
        background: "#ffffff",
        foreground: "#d1d5db",
        label: "synthetic regression",
      })
    ).toThrow(SYNTHETIC_REGRESSION_ERROR_PATTERN);
  });

  it("parses OKLCH colors emitted by modern browsers", () => {
    const color = parseCssColor("oklch(70% 0.1 120 / 50%)");

    expect(color.alpha).toBe(0.5);
    expect(color.r).toBeGreaterThanOrEqual(0);
    expect(color.r).toBeLessThanOrEqual(255);
    expect(color.g).toBeGreaterThanOrEqual(0);
    expect(color.g).toBeLessThanOrEqual(255);
    expect(color.b).toBeGreaterThanOrEqual(0);
    expect(color.b).toBeLessThanOrEqual(255);
  });

  it("parses the OKLab colors Chromium serializes for color-mix backgrounds", () => {
    const color = parseCssColor("oklab(0.989 0 0 / 0.95)");

    expect(color.alpha).toBeCloseTo(0.95, 5);
    expect(color.r).toBeCloseTo(251, 0);
    expect(color.g).toBeCloseTo(251, 0);
    expect(color.b).toBeCloseTo(251, 0);
  });

  it("resolves OKLab percentage and none components", () => {
    expect(parseCssColor("oklab(50% none none / none)")).toEqual(
      parseCssColor("oklab(0.5 0 0 / 0)")
    );
    expect(parseCssColor("oklab(0.5 25% -25%)")).toEqual(
      parseCssColor("oklab(0.5 0.1 -0.1)")
    );
  });

  it("parses the CIE lab() the production bundle serves theme tokens as", () => {
    const light = parseCssColor("lab(98.724% 0 0)");
    expect([light.r, light.g, light.b].map(Math.round)).toEqual([
      251, 251, 251,
    ]);
    expect(light.alpha).toBe(1);

    const dark = parseCssColor("lab(13.5333% .104085 -3.00337)");
    expect([dark.r, dark.g, dark.b].map(Math.round)).toEqual([33, 35, 39]);
  });

  it("reads the same card from either build pipeline's serialization", () => {
    const authored = parseCssColor("oklch(0.989 0 0)");
    const downleveled = parseCssColor("lab(98.724 0 0)");

    expect(downleveled.r).toBeCloseTo(authored.r, 0);
    expect(downleveled.g).toBeCloseTo(authored.g, 0);
    expect(downleveled.b).toBeCloseTo(authored.b, 0);
  });

  it("resolves CIE lab percentage, none and slash-alpha components", () => {
    expect(parseCssColor("lab(100% 0 0)")).toEqual(
      parseCssColor("lab(100 0 0)")
    );
    expect(parseCssColor("lab(50 20% -20%)")).toEqual(
      parseCssColor("lab(50 25 -25)")
    );
    expect(parseCssColor("lab(100% 0 0/.14)").alpha).toBeCloseTo(0.14, 5);
    expect(parseCssColor("lab(50% none none / none)")).toEqual(
      parseCssColor("lab(50 0 0 / 0)")
    );
  });

  it("keeps oklab() out of the CIE lab() branch", () => {
    expect(parseCssColor("oklab(0.989 0 0)")).not.toEqual(
      parseCssColor("lab(0.989 0 0)")
    );
    expect(parseCssColor("lab(0.989 0 0)").r).toBeLessThan(10);
  });

  it("composites an OKLab layer over an opaque background", () => {
    expect(
      resolveCompositedBackground(["oklab(0.989 0 0 / 0.5)", "rgb(0, 0, 0)"])
    ).toBe("rgb(126, 126, 126)");
  });

  it("parses modern space-separated RGB colors", () => {
    const color = parseCssColor("rgb(10 20 30 / 50%)");

    expect(color).toEqual({ alpha: 0.5, b: 30, g: 20, r: 10 });
  });

  it("composites translucent background layers before checking contrast", () => {
    const background = resolveCompositedBackground([
      "rgba(255, 255, 255, 0.8)",
      "rgb(0, 0, 0)",
    ]);

    expect(background).toBe("rgb(204, 204, 204)");
    expect(() =>
      assertContrastPair({
        background,
        foreground: "rgb(255, 255, 255)",
        label: "translucent background regression",
      })
    ).toThrow(TRANSLUCENT_REGRESSION_ERROR_PATTERN);
  });
});

describe("colour-vision-deficiency simulation", () => {
  const RED = parseCssColor("#ff0000");
  const GREEN = parseCssColor("#00ff00");
  const BLUE = parseCssColor("#0000ff");
  const GREY = parseCssColor("#808080");
  const CHANNEL_TOLERANCE = 0.5;

  it("collapses red and green onto the one axis a dichromat still has", () => {
    for (const deficiency of Object.values(ColorVisionDeficiency)) {
      for (const primary of [RED, GREEN]) {
        const simulated = simulateColorVisionDeficiency(primary, deficiency);
        expect(simulated.r).toBeCloseTo(simulated.g, 0);
      }
    }
  });

  it("leaves the blue primary exactly where it found it", () => {
    for (const deficiency of Object.values(ColorVisionDeficiency)) {
      const simulated = simulateColorVisionDeficiency(BLUE, deficiency);

      expect(simulated.r).toBeCloseTo(0, CHANNEL_TOLERANCE);
      expect(simulated.g).toBeCloseTo(0, CHANNEL_TOLERANCE);
      expect(simulated.b).toBeCloseTo(255, CHANNEL_TOLERANCE);
    }
  });

  it("leaves an achromatic colour where it found it", () => {
    for (const deficiency of Object.values(ColorVisionDeficiency)) {
      const simulated = simulateColorVisionDeficiency(GREY, deficiency);

      expect(simulated.r).toBeCloseTo(GREY.r, CHANNEL_TOLERANCE);
      expect(simulated.g).toBeCloseTo(GREY.g, CHANNEL_TOLERANCE);
      expect(simulated.b).toBeCloseTo(GREY.b, CHANNEL_TOLERANCE);
    }
  });

  it("shows why a contrast ratio alone cannot certify a palette", () => {
    const typical = contrastRatio(RED, GREEN);
    const protanopic = contrastRatio(
      simulateColorVisionDeficiency(RED, ColorVisionDeficiency.Protanopia),
      simulateColorVisionDeficiency(GREEN, ColorVisionDeficiency.Protanopia)
    );

    expect(typical).toBeLessThan(ContrastThreshold.NonText);
    expect(protanopic).toBeGreaterThan(typical);
  });

  it("carries alpha through untouched", () => {
    const translucent = parseCssColor("rgba(255, 0, 0, 0.4)");

    expect(
      simulateColorVisionDeficiency(
        translucent,
        ColorVisionDeficiency.Deuteranopia
      ).alpha
    ).toBe(0.4);
  });
});
