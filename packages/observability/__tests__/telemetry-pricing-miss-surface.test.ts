import { describe, expect, it } from "vitest";
import {
  desktopTelemetryEventSchema,
  TokenCostPricingMissSurface,
} from "../telemetry/schema";
import { TelemetryCategory } from "../telemetry/telemetry-category";

const PRICING_MISS_EVENT = {
  schemaVersion: "1",
  category: TelemetryCategory.TokenCostPricingMiss,
  severity: "warn",
  timestamp: "2026-08-19T00:00:00.000Z",
  trace: {
    commandId: "cmd-1",
    operationId: "op-1",
    computeTargetId: "target-1",
    gatewaySessionId: "3f2504e0-4f89-41d3-9a0c-0305e82c3301",
  },
};

describe("token-cost pricing-miss surface mirror (ISS-7261)", () => {
  it("accepts the per-component-invocation surface and keeps its diagnostics", () => {
    const result = desktopTelemetryEventSchema.safeParse({
      ...PRICING_MISS_EVENT,
      diagnostics: {
        tokenCostPricingMiss: {
          model: "gpt-5.6-sol",
          reason: "no_match",
          surface: "component_invocation",
          sessionId: "sess-7261",
        },
      },
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.diagnostics?.tokenCostPricingMiss).toEqual({
        model: "gpt-5.6-sol",
        reason: "no_match",
        surface: "component_invocation",
        sessionId: "sess-7261",
      });
    }
  });

  it("accepts every surface the desktop producer emits, as ITSELF", () => {
    const surfaces = [
      "synced_session",
      "sync_resolver",
      "branch_projection",
      "trace_activity",
      "imported_token_costs",
      "component_invocation",
    ] as const;

    for (const surface of surfaces) {
      const result = desktopTelemetryEventSchema.safeParse({
        ...PRICING_MISS_EVENT,
        diagnostics: {
          tokenCostPricingMiss: {
            model: "gpt-5.6-sol",
            reason: "no_match",
            surface,
          },
        },
      });

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.diagnostics?.tokenCostPricingMiss?.surface).toBe(
          surface
        );
      }
    }
  });

  it("folds a surface no producer emits, rather than widening to any string", () => {
    const result = desktopTelemetryEventSchema.safeParse({
      ...PRICING_MISS_EVENT,
      diagnostics: {
        tokenCostPricingMiss: {
          model: "gpt-5.6-sol",
          reason: "no_match",
          surface: "not_a_real_surface",
        },
      },
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.diagnostics?.tokenCostPricingMiss).toEqual({
        model: "gpt-5.6-sol",
        reason: "no_match",
        surface: TokenCostPricingMissSurface.Unknown,
      });
    }
  });
});
