import { describe, expect, it } from "vitest";
import { sessionMeshImpactMeasurementValidator } from "../session-mesh-impact.ts";

describe("Mesh impact wire measurement", () => {
  it("distinguishes missing values from measured zero", () => {
    expect(
      sessionMeshImpactMeasurementValidator.parse({
        value: null,
        observations: 0,
        completeObservations: 0,
      }).value
    ).toBeNull();
    expect(
      sessionMeshImpactMeasurementValidator.parse({
        value: 0,
        observations: 1,
        completeObservations: 1,
      }).value
    ).toBe(0);
  });
  it.each([
    { value: -1, observations: 1, completeObservations: 1 },
    {
      value: Number.POSITIVE_INFINITY,
      observations: 1,
      completeObservations: 1,
    },
    { value: 1, observations: 0.5, completeObservations: 0 },
    { value: 1, observations: 1, completeObservations: 2 },
  ])("rejects impossible trusted-boundary operands %s", (input) => {
    expect(sessionMeshImpactMeasurementValidator.safeParse(input).success).toBe(
      false
    );
  });
});
