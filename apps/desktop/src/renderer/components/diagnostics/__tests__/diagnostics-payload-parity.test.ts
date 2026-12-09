import type { DiagnosticsPayload } from "@repo/app/diagnostics/lib/diagnostics-payload";
import { describe, expect, it } from "vitest";
import type { DiagnosticsData } from "../../../../shared/diagnostics-contract";

type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;

const PAYLOAD_CONTRACTS_MATCH: Equals<DiagnosticsData, DiagnosticsPayload> =
  true;

type ProducerOnlyKeys = Exclude<
  keyof DiagnosticsData,
  keyof DiagnosticsPayload
>;
type SurfaceOnlyKeys = Exclude<keyof DiagnosticsPayload, keyof DiagnosticsData>;

const NO_PRODUCER_ONLY_FIELD: Equals<ProducerOnlyKeys, never> = true;
const NO_SURFACE_ONLY_FIELD: Equals<SurfaceOnlyKeys, never> = true;

describe("desktop diagnostics payload parity", () => {
  it("holds the IPC contract and the render contract to one shape", () => {
    expect([
      PAYLOAD_CONTRACTS_MATCH,
      NO_PRODUCER_ONLY_FIELD,
      NO_SURFACE_ONLY_FIELD,
    ]).toEqual([true, true, true]);
  });
});
