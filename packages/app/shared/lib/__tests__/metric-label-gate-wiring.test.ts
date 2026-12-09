import {
  MergedLocPerDollarBasis,
  resolveCanonicalMergedLocPerDollarLabel,
  resolveMergedLocPerDollarLabel,
} from "@repo/api/src/types/merged-loc-per-dollar-basis";
import { describe, expect, it } from "vitest";
import {
  ONE_LABEL_PER_METRIC_SESSIONS_SUMMARY_CARD_LABELS,
  SESSIONS_SUMMARY_CARD_LABELS,
  SessionsSummaryCardId,
} from "../../../agents/components/sessions/sessions-summary-card-visibility";

const UNRECOGNISED_BASIS = "a-basis-this-build-never-compiled";

describe("ISS-10667 the Sessions card labels swap as a whole map", () => {
  it("keeps the dollar row canonical on the ungated map too", () => {
    expect(SESSIONS_SUMMARY_CARD_LABELS[SessionsSummaryCardId.Cost]).toBe(
      "Total estimated cost"
    );
  });

  it("puts every gated row on its canonical phrase", () => {
    expect(
      ONE_LABEL_PER_METRIC_SESSIONS_SUMMARY_CARD_LABELS[
        SessionsSummaryCardId.Tokens
      ]
    ).toBe("Total tokens");
    expect(
      ONE_LABEL_PER_METRIC_SESSIONS_SUMMARY_CARD_LABELS[
        SessionsSummaryCardId.Cost
      ]
    ).toBe("Total estimated cost");
    expect(
      ONE_LABEL_PER_METRIC_SESSIONS_SUMMARY_CARD_LABELS[
        SessionsSummaryCardId.LocPerDollar
      ]
    ).toBe("Merged LOC per $");
  });
});

describe("ISS-10667 the ratio fold keeps its unrecognized-basis arm", () => {
  it("names the merged basis canonically once gated", () => {
    expect(
      resolveCanonicalMergedLocPerDollarLabel(
        MergedLocPerDollarBasis.MergedLinesOverTotalCost
      )
    ).toBe("Merged LOC per $");
    expect(
      resolveMergedLocPerDollarLabel(
        MergedLocPerDollarBasis.MergedLinesOverTotalCost
      )
    ).toBe("LOC / $");
  });

  it("refuses to assert a basis this build does not know", () => {
    expect(resolveCanonicalMergedLocPerDollarLabel(UNRECOGNISED_BASIS)).toBe(
      resolveMergedLocPerDollarLabel(UNRECOGNISED_BASIS)
    );
    expect(
      resolveCanonicalMergedLocPerDollarLabel(UNRECOGNISED_BASIS)
    ).not.toBe("Merged LOC per $");
  });
});
