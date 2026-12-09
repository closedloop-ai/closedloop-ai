import { describe, expect, it } from "vitest";
import { shouldEmitBrowserSourceMaps } from "@/lib/datadog-rum/source-maps";

describe("shouldEmitBrowserSourceMaps", () => {
  it("emits maps when the upload flag is on", () => {
    expect(shouldEmitBrowserSourceMaps({ DD_SOURCEMAP_UPLOAD: "true" })).toBe(
      true
    );
  });

  it("stays off when the flag is absent", () => {
    expect(shouldEmitBrowserSourceMaps({})).toBe(false);
  });

  it("stays off for any value other than the exact string true", () => {
    for (const value of ["1", "yes", "TRUE", "on", "", "false"]) {
      expect(shouldEmitBrowserSourceMaps({ DD_SOURCEMAP_UPLOAD: value })).toBe(
        false
      );
    }
  });

  it("refuses to emit on a Vercel build even when the flag is on", () => {
    expect(
      shouldEmitBrowserSourceMaps({
        DD_SOURCEMAP_UPLOAD: "true",
        VERCEL: "1",
      })
    ).toBe(false);
  });
});
