import { describe, expect, it } from "vitest";
import { LOC_PER_DOLLAR_LABEL } from "../utils/loc-per-dollar";
import {
  DEFAULT_NUMERATOR_PROVIDER,
  NUMERATOR_PROVIDER_DESCRIPTORS,
  NumeratorProvider,
  numeratorBasisFor,
  numeratorProviderDescriptor,
  parseNumeratorProvider,
  perDollarLabelFor,
  perDollarShortLabelFor,
  perDollarUnitLabelFor,
} from "./numerator-provider";

describe("numerator provider seam", () => {
  it("describes every member of the closed provider set", () => {
    for (const providerId of Object.values(NumeratorProvider)) {
      const descriptor = NUMERATOR_PROVIDER_DESCRIPTORS[providerId];
      expect(descriptor.id).toBe(providerId);
      expect(descriptor.unitLabel.length).toBeGreaterThan(0);
      expect(descriptor.unitName.length).toBeGreaterThan(0);
    }
  });

  it("treats LOC as a provider rather than a hardcoded baseline", () => {
    expect(DEFAULT_NUMERATOR_PROVIDER).toBe(NumeratorProvider.Loc);
    expect(
      numeratorProviderDescriptor(NumeratorProvider.Loc).requiresAssociation
    ).toBe(false);
  });

  it("marks an externally sourced provider as needing association", () => {
    expect(
      numeratorProviderDescriptor(NumeratorProvider.Pensero).requiresAssociation
    ).toBe(true);
  });

  it("carries the unit on the wire basis so copy never hardcodes it", () => {
    expect(numeratorBasisFor(NumeratorProvider.Pensero)).toEqual({
      providerId: NumeratorProvider.Pensero,
      unitLabel:
        NUMERATOR_PROVIDER_DESCRIPTORS[NumeratorProvider.Pensero].unitLabel,
    });
    expect(numeratorBasisFor(NumeratorProvider.Loc).unitLabel).not.toBe(
      numeratorBasisFor(NumeratorProvider.Pensero).unitLabel
    );
  });

  it("refuses to substitute the default for an unrecognized provider", () => {
    expect(parseNumeratorProvider("jira")).toBeNull();
    expect(parseNumeratorProvider(undefined)).toBeNull();
    expect(parseNumeratorProvider(7)).toBeNull();
    expect(parseNumeratorProvider(NumeratorProvider.Pensero)).toBe(
      NumeratorProvider.Pensero
    );
  });
});

describe("ISS-9814 per-dollar labels", () => {
  it("spells each provider's spaced per-dollar label", () => {
    expect(perDollarLabelFor(NumeratorProvider.Loc)).toBe("LOC / $");
    expect(perDollarLabelFor(NumeratorProvider.Pensero)).toBe(
      "Pensero pts / $"
    );
  });

  it("spells each provider's compact per-dollar unit", () => {
    expect(perDollarUnitLabelFor(NumeratorProvider.Loc)).toBe("LOC/$");
    expect(perDollarUnitLabelFor(NumeratorProvider.Pensero)).toBe(
      "Pensero pts/$"
    );
  });

  it("ISS-11117: spells each provider's SHORT per-dollar label", () => {
    expect(perDollarShortLabelFor(NumeratorProvider.Loc)).toBe("LOC / $");
    expect(perDollarShortLabelFor(NumeratorProvider.Pensero)).toBe("Pts / $");
  });

  it("ISS-11117: keeps the SHORT LOC arm on the canonical LOC/$ label", () => {
    expect(perDollarShortLabelFor(NumeratorProvider.Loc)).toBe(
      LOC_PER_DOLLAR_LABEL
    );
  });

  it("keeps the LOC arm byte-identical to the canonical LOC/$ label", () => {
    expect(perDollarLabelFor(NumeratorProvider.Loc)).toBe(LOC_PER_DOLLAR_LABEL);
  });

  it("never labels one provider's ratio with another's unit", () => {
    const labels = Object.values(NumeratorProvider).map(perDollarLabelFor);
    expect(new Set(labels).size).toBe(labels.length);
    expect(perDollarLabelFor(NumeratorProvider.Pensero)).not.toContain(
      NUMERATOR_PROVIDER_DESCRIPTORS[NumeratorProvider.Loc].unitLabel
    );
  });
});
