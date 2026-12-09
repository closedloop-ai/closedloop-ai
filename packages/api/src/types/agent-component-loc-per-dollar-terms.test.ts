import { describe, expect, it } from "vitest";
import {
  COMPONENT_LOC_PER_DOLLAR_DENOMINATOR,
  COMPONENT_LOC_PER_DOLLAR_NUMERATOR,
  COMPONENT_LOC_PER_DOLLAR_POPULATION,
} from "./agent-component";

const DOCUMENTED_RATIO =
  "lines changed per dollar across the sessions that used this component";

describe("the component LOC/$ terms", () => {
  it("reassembles into the documented sentence", () => {
    expect(
      `${COMPONENT_LOC_PER_DOLLAR_NUMERATOR} per dollar across ${COMPONENT_LOC_PER_DOLLAR_POPULATION}`
    ).toBe(DOCUMENTED_RATIO);
  });

  it("divides over the same population it sums", () => {
    expect(COMPONENT_LOC_PER_DOLLAR_DENOMINATOR).toBe(
      `estimated cost across ${COMPONENT_LOC_PER_DOLLAR_POPULATION}`
    );
  });

  it("claims no merge gate on any term", () => {
    for (const term of [
      COMPONENT_LOC_PER_DOLLAR_NUMERATOR,
      COMPONENT_LOC_PER_DOLLAR_DENOMINATOR,
      COMPONENT_LOC_PER_DOLLAR_POPULATION,
    ]) {
      expect(term).not.toContain("merged");
    }
  });
});
