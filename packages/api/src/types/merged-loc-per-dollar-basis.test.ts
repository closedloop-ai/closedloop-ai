import { describe, expect, it } from "vitest";
import type { AgentSessionUsageSummary } from "./agent-session";
import {
  MERGED_LOC_PER_DOLLAR_DETAIL_UNRECOGNIZED_BASIS,
  MERGED_LOC_PER_DOLLAR_DETAIL_WITHOUT_BASIS,
  MERGED_LOC_PER_DOLLAR_HOW_UNRECOGNIZED_BASIS,
  MERGED_LOC_PER_DOLLAR_HOW_WITHOUT_BASIS,
  MERGED_LOC_PER_DOLLAR_LABEL_UNRECOGNIZED_BASIS,
  MERGED_LOC_PER_DOLLAR_LABEL_WITHOUT_BASIS,
  MERGED_LOC_PER_DOLLAR_WHAT_UNRECOGNIZED_BASIS,
  MERGED_LOC_PER_DOLLAR_WHAT_WITHOUT_BASIS,
  MergedLocPerDollarBasis,
  resolveMergedLocPerDollarDetail,
  resolveMergedLocPerDollarHow,
  resolveMergedLocPerDollarLabel,
  resolveMergedLocPerDollarWhat,
} from "./merged-loc-per-dollar-basis";

const TOTAL_COST_SENTENCE =
  "Merged gross lines divided by the total estimated cost across matched sessions.";

const UNRECOGNIZED_SENTENCE =
  "This figure was computed on a basis this version of the app does not recognize.";

const TOTAL_COST_WHAT =
  "Lines of code merged per dollar, output efficiency. Higher is better.";

const UNRECOGNIZED_WHAT =
  "Numerator and denominator are not stated by this response.";

const SHIPPED_LABEL = "LOC / $";
const UNRECOGNIZED_LABEL = "Efficiency ratio";

const SHIPPED_DETAIL = "across sessions in range";
const UNRECOGNIZED_DETAIL = "scope not stated";

function basisFromNewerServer(): string | undefined {
  const payload: { mergedLocPerDollarBasis?: string } = JSON.parse(
    '{"mergedLocPerDollar":3.5,"mergedLocPerDollarBasis":"pensero_points_over_total_cost"}'
  );
  return payload.mergedLocPerDollarBasis;
}

describe("resolveMergedLocPerDollarHow", () => {
  it("states the total-cost basis the server actually published", () => {
    expect(
      resolveMergedLocPerDollarHow(
        MergedLocPerDollarBasis.MergedLinesOverTotalCost
      )
    ).toBe(TOTAL_COST_SENTENCE);
  });

  it("falls back to the pre-ISS-9848 sentence when the producer states no basis", () => {
    expect(resolveMergedLocPerDollarHow(undefined)).toBe(TOTAL_COST_SENTENCE);
  });

  it("coarsens a basis from a newer server instead of throwing or guessing", () => {
    const basis = basisFromNewerServer();

    expect(resolveMergedLocPerDollarHow(basis)).toBe(UNRECOGNIZED_SENTENCE);
    expect(resolveMergedLocPerDollarHow(basis)).not.toBe(TOTAL_COST_SENTENCE);
  });

  it("tells two responses carrying the SAME ratio and DIFFERENT bases apart", () => {
    const known = resolveMergedLocPerDollarHow(
      MergedLocPerDollarBasis.MergedLinesOverTotalCost
    );
    const newer = resolveMergedLocPerDollarHow(basisFromNewerServer());

    expect(known).not.toBe(newer);
  });

  it("does not resolve an inherited property as a known basis", () => {
    expect(resolveMergedLocPerDollarHow("__proto__")).toBe(
      UNRECOGNIZED_SENTENCE
    );
    expect(resolveMergedLocPerDollarHow("constructor")).toBe(
      UNRECOGNIZED_SENTENCE
    );
  });
});

describe("ISS-9848 exported sentences", () => {
  it("says the same thing for a stated total-cost basis as for no basis at all", () => {
    expect(MERGED_LOC_PER_DOLLAR_HOW_WITHOUT_BASIS).toBe(TOTAL_COST_SENTENCE);
    expect(
      resolveMergedLocPerDollarHow(
        MergedLocPerDollarBasis.MergedLinesOverTotalCost
      )
    ).toBe(MERGED_LOC_PER_DOLLAR_HOW_WITHOUT_BASIS);
  });

  it("keeps the unrecognized sentence free of any claim about the numerator", () => {
    expect(MERGED_LOC_PER_DOLLAR_HOW_UNRECOGNIZED_BASIS).toBe(
      UNRECOGNIZED_SENTENCE
    );
  });
});

describe("resolveMergedLocPerDollarWhat", () => {
  it("states the lines-per-dollar metric the total-cost basis publishes", () => {
    expect(
      resolveMergedLocPerDollarWhat(
        MergedLocPerDollarBasis.MergedLinesOverTotalCost
      )
    ).toBe(TOTAL_COST_WHAT);
  });

  it("keeps the pre-ISS-9848 sentence when the producer states no basis", () => {
    expect(resolveMergedLocPerDollarWhat(undefined)).toBe(TOTAL_COST_WHAT);
    expect(MERGED_LOC_PER_DOLLAR_WHAT_WITHOUT_BASIS).toBe(TOTAL_COST_WHAT);
  });

  it("names neither side of the ratio, nor a direction, for a newer server's basis", () => {
    const basis = basisFromNewerServer();

    expect(resolveMergedLocPerDollarWhat(basis)).toBe(UNRECOGNIZED_WHAT);
    expect(MERGED_LOC_PER_DOLLAR_WHAT_UNRECOGNIZED_BASIS).toBe(
      UNRECOGNIZED_WHAT
    );
    expect(resolveMergedLocPerDollarWhat(basis)).not.toContain("Lines of code");
    expect(resolveMergedLocPerDollarWhat(basis)).not.toContain("per dollar");
    expect(resolveMergedLocPerDollarWhat(basis)).not.toContain(
      "Higher is better"
    );
  });

  it("does not resolve an inherited property as a known basis", () => {
    expect(resolveMergedLocPerDollarWhat("__proto__")).toBe(UNRECOGNIZED_WHAT);
    expect(resolveMergedLocPerDollarWhat("constructor")).toBe(
      UNRECOGNIZED_WHAT
    );
  });
});

describe("ISS-9848 — the two sentences resolve on the SAME arm", () => {
  it("coarsens BOTH sentences for a basis this build cannot describe", () => {
    const basis = basisFromNewerServer();

    expect(resolveMergedLocPerDollarWhat(basis)).toBe(UNRECOGNIZED_WHAT);
    expect(resolveMergedLocPerDollarHow(basis)).toBe(UNRECOGNIZED_SENTENCE);
  });

  it("states BOTH sentences for a basis the server named", () => {
    const basis = MergedLocPerDollarBasis.MergedLinesOverTotalCost;

    expect(resolveMergedLocPerDollarWhat(basis)).toBe(TOTAL_COST_WHAT);
    expect(resolveMergedLocPerDollarHow(basis)).toBe(TOTAL_COST_SENTENCE);
  });

  it("states BOTH sentences for a producer that names none", () => {
    expect(resolveMergedLocPerDollarWhat(undefined)).toBe(TOTAL_COST_WHAT);
    expect(resolveMergedLocPerDollarHow(undefined)).toBe(TOTAL_COST_SENTENCE);
  });
});

describe("ISS-9848 — the CONSUMER field is an open string (whitlockk review on #6929)", () => {
  it("admits a basis this build never compiled against, with no cast", () => {
    const fromNewerServer: AgentSessionUsageSummary["mergedLocPerDollarBasis"] =
      "pensero_points_over_total_cost";

    expect(resolveMergedLocPerDollarHow(fromNewerServer)).toBe(
      UNRECOGNIZED_SENTENCE
    );
    expect(resolveMergedLocPerDollarWhat(fromNewerServer)).toBe(
      UNRECOGNIZED_WHAT
    );
  });

  it("still admits every member the server can emit", () => {
    const emitted: AgentSessionUsageSummary["mergedLocPerDollarBasis"] =
      MergedLocPerDollarBasis.MergedLinesOverTotalCost;

    expect(resolveMergedLocPerDollarHow(emitted)).toBe(TOTAL_COST_SENTENCE);
    expect(resolveMergedLocPerDollarWhat(emitted)).toBe(TOTAL_COST_WHAT);
  });
});

describe("ISS-9978 — the label and the caption are basis-dependent too", () => {
  it("names the unit for a stated basis and for a producer that states none", () => {
    expect(
      resolveMergedLocPerDollarLabel(
        MergedLocPerDollarBasis.MergedLinesOverTotalCost
      )
    ).toBe(SHIPPED_LABEL);
    expect(resolveMergedLocPerDollarLabel(undefined)).toBe(SHIPPED_LABEL);
    expect(MERGED_LOC_PER_DOLLAR_LABEL_WITHOUT_BASIS).toBe(SHIPPED_LABEL);
  });

  it("stops naming the unit and the numerator for a newer server's basis", () => {
    const basis = basisFromNewerServer();

    expect(resolveMergedLocPerDollarLabel(basis)).toBe(UNRECOGNIZED_LABEL);
    expect(MERGED_LOC_PER_DOLLAR_LABEL_UNRECOGNIZED_BASIS).toBe(
      UNRECOGNIZED_LABEL
    );
    expect(resolveMergedLocPerDollarLabel(basis)).not.toContain("LOC");
    expect(resolveMergedLocPerDollarLabel(basis)).not.toContain("$");
  });

  it("states the population for a stated basis and for a producer that states none", () => {
    expect(
      resolveMergedLocPerDollarDetail(
        MergedLocPerDollarBasis.MergedLinesOverTotalCost
      )
    ).toBe(SHIPPED_DETAIL);
    expect(resolveMergedLocPerDollarDetail(undefined)).toBe(SHIPPED_DETAIL);
    expect(MERGED_LOC_PER_DOLLAR_DETAIL_WITHOUT_BASIS).toBe(SHIPPED_DETAIL);
  });

  it("stops claiming a population for a newer server's basis", () => {
    const basis = basisFromNewerServer();

    expect(resolveMergedLocPerDollarDetail(basis)).toBe(UNRECOGNIZED_DETAIL);
    expect(MERGED_LOC_PER_DOLLAR_DETAIL_UNRECOGNIZED_BASIS).toBe(
      UNRECOGNIZED_DETAIL
    );
    expect(resolveMergedLocPerDollarDetail(basis)).not.toContain("in range");
  });

  it("lands all FOUR strings on the same arm for one basis", () => {
    const basis = basisFromNewerServer();

    expect(resolveMergedLocPerDollarLabel(basis)).toBe(UNRECOGNIZED_LABEL);
    expect(resolveMergedLocPerDollarDetail(basis)).toBe(UNRECOGNIZED_DETAIL);
    expect(resolveMergedLocPerDollarWhat(basis)).toBe(UNRECOGNIZED_WHAT);
    expect(resolveMergedLocPerDollarHow(basis)).toBe(UNRECOGNIZED_SENTENCE);
  });

  it("does not resolve an inherited property as a known basis", () => {
    expect(resolveMergedLocPerDollarLabel("__proto__")).toBe(
      UNRECOGNIZED_LABEL
    );
    expect(resolveMergedLocPerDollarDetail("constructor")).toBe(
      UNRECOGNIZED_DETAIL
    );
  });
});
