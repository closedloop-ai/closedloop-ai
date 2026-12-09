import { describe, expect, it } from "vitest";
import { BRANCHES_SUMMARY_CANONICAL_CARD_SPECS } from "../../components/approved-branches-summary-cards";
import {
  BRANCHES_HEADLINE_CARD_ID,
  CANONICAL_BRANCH_SUMMARY_CARD_IDS,
} from "../branches-summary-card-ids";

describe("Branches summary card ids", () => {
  it("matches the canonical row the live strip paints", () => {
    expect(CANONICAL_BRANCH_SUMMARY_CARD_IDS).toEqual([
      BRANCHES_HEADLINE_CARD_ID,
      ...BRANCHES_SUMMARY_CANONICAL_CARD_SPECS.map((card) => card.id),
    ]);
  });
});
