import { Prisma } from "@repo/database";
import { describe, expect, it } from "vitest";
import {
  attributeDeliveryPoints,
  type DeliveryPointAttributionRow,
} from "@/lib/delivery-points/delivery-point-attribution";

const BRANCH_A = "branch-artifact-a";
const BRANCH_B = "branch-artifact-b";
const OUTSIDE = "branch-artifact-outside";

describe("attributeDeliveryPoints cohort recovery", () => {
  it("counts a two-branch refusal when BOTH branches are in the cohort", () => {
    const attribution = attributeDeliveryPoints(
      [
        row("a1", "4", BRANCH_A, "i-1"),
        row("s1", "6", BRANCH_A, "i-2"),
        row("s2", "6", BRANCH_B, "i-2"),
      ],
      [BRANCH_A, BRANCH_B]
    );

    expect(attribution.attributedPoints?.toString()).toBe("4");
    expect(attribution.cohortPoints?.toString()).toBe("16");
    expect(attribution.unattributed.cohortUnresolvedRowCount).toBe(0);
    expect(attribution.unattributed.unresolvedBranchRowCount).toBe(2);
  });

  it("keeps a refusal OUT when one named branch is outside the cohort", () => {
    const attribution = attributeDeliveryPoints(
      [
        row("a1", "4", BRANCH_A, "i-1"),
        row("s1", "6", BRANCH_A, "i-2"),
        row("s2", "6", OUTSIDE, "i-2"),
      ],
      [BRANCH_A]
    );

    expect(attribution.cohortPoints?.toString()).toBe("4");
    expect(attribution.unattributed.cohortUnresolvedRowCount).toBe(2);
  });

  it("keeps a refusal OUT when no row resolved to any branch at all", () => {
    const attribution = attributeDeliveryPoints(
      [
        row("a1", "4", BRANCH_A, "i-1"),
        row("u1", "6", null, "i-2"),
        row("u2", "6", null, "i-2"),
      ],
      [BRANCH_A]
    );

    expect(attribution.cohortPoints?.toString()).toBe("4");
    expect(attribution.unattributed.cohortUnresolvedRowCount).toBe(2);
  });

  it("refuses a recovered group carrying a corrupt stored share", () => {
    const attribution = attributeDeliveryPoints(
      [
        row("a1", "4", BRANCH_A, "i-1"),
        row("s1", "-6", BRANCH_A, "i-2"),
        row("s2", "6", BRANCH_B, "i-2"),
      ],
      [BRANCH_A, BRANCH_B]
    );

    expect(attribution.cohortPoints?.toString()).toBe("4");
    expect(attribution.unattributed.cohortUnresolvedRowCount).toBe(0);
    expect(attribution.unattributed.cohortCorruptStoredShareRowCount).toBe(2);
  });

  it("charges a sole-branch corrupt refusal to the cohort as unreadable values", () => {
    const attribution = attributeDeliveryPoints(
      [
        row("a1", "4", BRANCH_A, "i-1"),
        row("c1", "6", BRANCH_B, "i-2"),
        row("c2", "-6", BRANCH_B, "i-2"),
      ],
      [BRANCH_A, BRANCH_B]
    );

    expect(attribution.cohortPoints?.toString()).toBe("4");
    expect(attribution.unattributed.cohortUnresolvedRowCount).toBe(0);
    expect(attribution.unattributed.cohortCorruptStoredShareRowCount).toBe(2);
  });

  it("keeps a straddling refusal's cause as ambiguity even when a share is corrupt", () => {
    const attribution = attributeDeliveryPoints(
      [
        row("a1", "4", BRANCH_A, "i-1"),
        row("s1", "-6", BRANCH_A, "i-2"),
        row("s2", "6", OUTSIDE, "i-2"),
      ],
      [BRANCH_A]
    );

    expect(attribution.unattributed.cohortUnresolvedRowCount).toBe(2);
    expect(attribution.unattributed.cohortCorruptStoredShareRowCount).toBe(0);
  });

  it("is a MEASUREMENT when only a recovered refusal counted, and null when nothing did", () => {
    const recovered = attributeDeliveryPoints(
      [row("s1", "6", BRANCH_A, "i-2"), row("s2", "6", BRANCH_B, "i-2")],
      [BRANCH_A, BRANCH_B]
    );
    expect(recovered.attributedPoints).toBeNull();
    expect(recovered.cohortPoints?.toString()).toBe("12");

    const nothing = attributeDeliveryPoints([], [BRANCH_A]);
    expect(nothing.cohortPoints).toBeNull();
  });
});

function row(
  id: string,
  points: string,
  branchArtifactId: string | null,
  providerInteractionId: string | null,
  deliveredOn: Date = ROW_DELIVERED_ON
): DeliveryPointAttributionRow {
  return {
    id,
    points: new Prisma.Decimal(points),
    branchArtifactId,
    providerInteractionId,
    deliveredOn,
  };
}

const ROW_DELIVERED_ON = new Date("2026-03-15T00:00:00.000Z");
