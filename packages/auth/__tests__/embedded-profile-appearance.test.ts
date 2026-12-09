import { describe, expect, it } from "vitest";
import {
  embeddedOrganizationProfileAppearance,
  embeddedProfileAppearance,
} from "../components/appearance";
import {
  collectAppearanceStrings,
  HEX_COLOR_PATTERN,
  RAW_PIXEL_PATTERN,
} from "./appearance-token-patterns";

const DESIGN_SYSTEM_CHROME_ELEMENT_KEYS = [
  "card",
  "cardBox",
  "navbar",
  "navbarButton",
  "navbarButton__active",
  "navbarButtonIcon",
  "formButtonPrimary",
  "formFieldInput",
  "profileSectionPrimaryButton",
  "badge",
  "membersPageInviteButton",
] as const;

const RAW_PIXEL_IDIOM_PATTERNS = [
  /^1px solid var\(--[\w-]+\)$/,
  /^0 0 0 3px var\(--ring\)$/,
  /^9999px$/,
];

function elementStyle(
  appearance: typeof embeddedProfileAppearance,
  key: string
): Record<string, unknown> {
  const elements = appearance.elements as Record<string, unknown>;
  return (elements[key] ?? {}) as Record<string, unknown>;
}

describe("embedded Clerk profile appearance (FEA-3965)", () => {
  it("themes the embedded UserProfile chrome with design-system token style objects", () => {
    const elements = embeddedProfileAppearance.elements as Record<
      string,
      unknown
    >;
    for (const key of DESIGN_SYSTEM_CHROME_ELEMENT_KEYS) {
      expect(elements[key], `missing appearance for "${key}"`).toBeDefined();
    }
    expect(elementStyle(embeddedProfileAppearance, "navbar")).toEqual(
      expect.objectContaining({ borderRight: "1px solid var(--border)" })
    );
    expect(elementStyle(embeddedProfileAppearance, "navbarButton")).toEqual(
      expect.objectContaining({ color: "var(--foreground)" })
    );
    expect(
      elementStyle(embeddedProfileAppearance, "navbarButton__active")
    ).toEqual(expect.objectContaining({ background: "var(--muted)" }));
    expect(elementStyle(embeddedProfileAppearance, "cardBox")).toEqual(
      expect.objectContaining({ boxShadow: "none", border: "none" })
    );
  });

  it("matches the DS Input recipe on the embedded form fields, focus ring included", () => {
    const input = elementStyle(embeddedProfileAppearance, "formFieldInput");
    expect(input).toEqual(
      expect.objectContaining({
        background: "var(--input)",
        borderColor: "var(--input-border)",
      })
    );
    expect(input["&:focus"]).toEqual(
      expect.objectContaining({
        borderColor: "var(--ring)",
        boxShadow: "0 0 0 3px var(--ring)",
      })
    );
  });

  it("keeps a single filled primary: profile-section actions are demoted, form submit and invite stay primary", () => {
    expect(
      elementStyle(embeddedProfileAppearance, "profileSectionPrimaryButton")
    ).toEqual(expect.objectContaining({ background: "transparent" }));
    expect(
      elementStyle(embeddedProfileAppearance, "formButtonPrimary")
    ).toEqual(expect.objectContaining({ background: "var(--primary)" }));
    expect(
      elementStyle(embeddedProfileAppearance, "membersPageInviteButton")
    ).toEqual(expect.objectContaining({ background: "var(--primary)" }));
  });

  it("styles the badge as the DS muted pill (radius + muted fill + border)", () => {
    const badge = elementStyle(embeddedProfileAppearance, "badge");
    expect(badge).toEqual(
      expect.objectContaining({
        color: "var(--muted-foreground)",
        borderColor: "var(--border)",
        borderRadius: "9999px",
        fontSize: "0.75rem",
      })
    );
  });

  it("uses only design-system tokens — no hard-coded hex colors or raw pixels", () => {
    for (const appearance of [
      embeddedProfileAppearance,
      embeddedOrganizationProfileAppearance,
    ]) {
      const values = collectAppearanceStrings(appearance.elements);
      for (const value of values) {
        expect(
          HEX_COLOR_PATTERN.test(value),
          `hard-coded hex color in "${value}"`
        ).toBe(false);
        if (RAW_PIXEL_IDIOM_PATTERNS.some((pattern) => pattern.test(value))) {
          continue;
        }
        expect(
          RAW_PIXEL_PATTERN.test(value),
          `raw pixel value in "${value}"`
        ).toBe(false);
      }
    }
  });

  it("derives the OrganizationProfile appearance from the shared config and hides the native slug field", () => {
    const orgElements =
      embeddedOrganizationProfileAppearance.elements as Record<string, unknown>;
    const profileElements = embeddedProfileAppearance.elements as Record<
      string,
      unknown
    >;
    for (const key of DESIGN_SYSTEM_CHROME_ELEMENT_KEYS) {
      expect(orgElements[key]).toEqual(profileElements[key]);
    }
    expect(orgElements.formField__slug).toEqual({ display: "none" });
    expect(orgElements.formFieldLabel__slug).toEqual({ display: "none" });
  });
});
