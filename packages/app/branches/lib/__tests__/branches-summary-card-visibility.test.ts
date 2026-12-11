import {
  ATTRIBUTED_SESSION_COST_LABEL,
  ATTRIBUTED_SESSION_COST_PER_ARTIFACT_LABEL,
} from "@repo/app/shared/lib/session-cost-labels";
import { describe, expect, it } from "vitest";
import {
  BRANCHES_HEADLINE_CARD_ID,
  BRANCHES_HEADLINE_CARD_LABEL,
  BranchesSessionCostCardId,
} from "../branches-summary-card-ids";
import {
  BRANCHES_SUMMARY_CARD_IDS,
  branchesSummaryCardOptions,
  resolveBranchesSummaryCardVisibility,
} from "../branches-summary-card-visibility";

describe("ISS-12664 Branches summary-card visibility", () => {
  it("lists one menu row per card, in the strip's order", () => {
    const options = branchesSummaryCardOptions((id) => `label:${id}`);

    expect(options.map((option) => option.key)).toEqual([
      ...BRANCHES_SUMMARY_CARD_IDS,
    ]);
    expect(options[0]).toEqual({
      key: BRANCHES_HEADLINE_CARD_ID,
      label: BRANCHES_HEADLINE_CARD_LABEL,
    });
    // ISS-14615 and ISS-14621: the session cost cards follow the headline,
    // named by their own labels rather than the metric dictionary.
    expect(options.slice(1, 3)).toEqual([
      {
        key: BranchesSessionCostCardId.Attributed,
        label: ATTRIBUTED_SESSION_COST_LABEL,
      },
      {
        key: BranchesSessionCostCardId.PerArtifact,
        label: ATTRIBUTED_SESSION_COST_PER_ARTIFACT_LABEL,
      },
    ]);
    expect(options[3]).toEqual({
      key: BRANCHES_SUMMARY_CARD_IDS[3],
      label: `label:${BRANCHES_SUMMARY_CARD_IDS[3]}`,
    });
  });

  it("treats an absent hidden set as every card shown", () => {
    const { allHidden, visibleCardKeys } =
      resolveBranchesSummaryCardVisibility(undefined);

    expect(allHidden).toBe(false);
    expect([...visibleCardKeys]).toEqual([...BRANCHES_SUMMARY_CARD_IDS]);
  });

  it("drops only the hidden ids and ignores ids it does not know", () => {
    const [first, ...rest] = BRANCHES_SUMMARY_CARD_IDS;

    const { allHidden, visibleCardKeys } = resolveBranchesSummaryCardVisibility(
      new Set([first, "card-from-a-newer-build"])
    );

    expect(allHidden).toBe(false);
    expect([...visibleCardKeys]).toEqual(rest);
  });

  it("reports allHidden only when every card is hidden", () => {
    expect(
      resolveBranchesSummaryCardVisibility(new Set(BRANCHES_SUMMARY_CARD_IDS))
        .allHidden
    ).toBe(true);
  });
});
