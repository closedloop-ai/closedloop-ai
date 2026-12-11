import { describe, expect, it, vi } from "vitest";
import DiagnosticsPage from "../page";

const { notFound } = vi.hoisted(() => ({
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
}));
vi.mock("next/navigation", () => ({ notFound }));
vi.mock("@/components/feature-flag-route-gate", () => ({
  FeatureFlagRouteGate: () => {
    throw new Error("Retired route must not read a flag");
  },
}));
describe("retired route", () => {
  it("uses the existing not-found recovery without waiting for PostHog", () => {
    expect(() => DiagnosticsPage()).toThrow("NEXT_NOT_FOUND");
    expect(notFound).toHaveBeenCalledOnce();
  });
});
