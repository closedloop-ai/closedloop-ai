import { describe, expect, it } from "vitest";
import {
  SESSION_MESH_EVIDENCE_ARM,
  SessionMeshEvidenceArm,
  sessionMeshAdoptionLift,
  sessionMeshDeliveryEvidenceValidator,
  sessionMeshProxyTotalsValidator,
  sessionMeshTripsSavedBy,
} from "../session-mesh-evidence";

const evidence = {
  messageId: "m1",
  arm: SessionMeshEvidenceArm.Delivered,
  subject: "src/a.ts",
  intentBeforeDelivery: true,
  editedDuringClaim: false,
  editedAfterClaim: false,
  subjectAdopted: null,
  abandonedInFlight: null,
  convergenceTrips: 3,
  placeboAdopted: false,
};

const totals = {
  observed: 10,
  subjectAdopted: 6,
  abandonedInFlight: 0,
  converged: 0,
  placeboAdopted: 2,
};

describe("SESSION_MESH_EVIDENCE_ARM", () => {
  it("lists every arm", () => {
    expect(SESSION_MESH_EVIDENCE_ARM).toEqual([
      SessionMeshEvidenceArm.Delivered,
      SessionMeshEvidenceArm.Withheld,
    ]);
  });
});

describe("sessionMeshDeliveryEvidenceValidator", () => {
  it("accepts nulls and trims strings", () => {
    const parsed = sessionMeshDeliveryEvidenceValidator.parse({
      ...evidence,
      messageId: "  m1  ",
      subject: "  src/a.ts  ",
      arm: SessionMeshEvidenceArm.Withheld,
      convergenceTrips: null,
      placeboAdopted: null,
    });
    expect(parsed).toEqual({
      ...evidence,
      arm: SessionMeshEvidenceArm.Withheld,
      convergenceTrips: null,
      placeboAdopted: null,
    });
  });

  it.each([
    ["messageId", "   "],
    ["messageId", "x".repeat(501)],
    ["subject", "x".repeat(1001)],
    ["arm", "maybe"],
    ["convergenceTrips", -1],
    ["convergenceTrips", 1.5],
    ["subjectAdopted", undefined],
  ])("rejects bad %s", (key, value) => {
    const result = sessionMeshDeliveryEvidenceValidator.safeParse({
      ...evidence,
      [key]: value,
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual([key]);
  });
});

describe("sessionMeshTripsSavedBy", () => {
  it("returns null when convergence is unknown", () => {
    expect(sessionMeshTripsSavedBy({ convergenceTrips: null }, 5)).toBeNull();
  });

  it.each([null, Number.NaN, Number.POSITIVE_INFINITY, -1])(
    "returns null for invalid baseline %s",
    (baseline) => {
      expect(sessionMeshTripsSavedBy({ convergenceTrips: 1 }, baseline)).toBe(
        null
      );
    }
  );

  it("returns baseline minus trips", () => {
    expect(sessionMeshTripsSavedBy({ convergenceTrips: 2 }, 5)).toBe(3);
  });

  it("accepts a zero baseline and clamps at 0", () => {
    expect(sessionMeshTripsSavedBy({ convergenceTrips: 0 }, 0)).toBe(0);
    expect(sessionMeshTripsSavedBy({ convergenceTrips: 9 }, 5)).toBe(0);
  });
});

describe("sessionMeshAdoptionLift", () => {
  it("returns lift over placebo", () => {
    expect(sessionMeshAdoptionLift(totals)).toBe(0.4);
  });

  it("can return a negative lift", () => {
    expect(
      sessionMeshAdoptionLift({
        ...totals,
        subjectAdopted: 1,
        placeboAdopted: 3,
      })
    ).toBe(-0.2);
  });

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    "returns null when observed is %s",
    (observed) => {
      expect(sessionMeshAdoptionLift({ ...totals, observed })).toBeNull();
    }
  );

  it("returns null when the lift is not finite", () => {
    expect(
      sessionMeshAdoptionLift({
        ...totals,
        subjectAdopted: Number.POSITIVE_INFINITY,
      })
    ).toBeNull();
  });
});

describe("sessionMeshProxyTotalsValidator", () => {
  it("accepts integer totals", () => {
    expect(sessionMeshProxyTotalsValidator.parse(totals)).toEqual(totals);
  });

  it("rejects a negative count with its path", () => {
    const result = sessionMeshProxyTotalsValidator.safeParse({
      ...totals,
      converged: -1,
    });
    expect(result.error?.issues[0]?.path).toEqual(["converged"]);
  });
});
