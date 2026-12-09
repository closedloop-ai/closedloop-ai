import { describe, expect, it } from "vitest";
import {
  boundSampledIdentifier,
  MAX_SAMPLED_IDENTIFIER_BYTES,
  SAMPLED_IDENTIFIER_TRUNCATION_MARKER,
} from "./sampled-identifier";

const TRAILING_LONE_SURROGATE = /[\uD800-\uDFFF]$/;

function byteLength(value: string): number {
  return Buffer.byteLength(value, "utf8");
}

describe("boundSampledIdentifier", () => {
  it("keeps a truncated ASCII identifier inside the byte cap", () => {
    const bounded = boundSampledIdentifier(
      "s".repeat(MAX_SAMPLED_IDENTIFIER_BYTES * 4)
    );

    expect(byteLength(bounded)).toBeLessThanOrEqual(
      MAX_SAMPLED_IDENTIFIER_BYTES
    );
    expect(bounded.endsWith(SAMPLED_IDENTIFIER_TRUNCATION_MARKER)).toBe(true);
  });

  it("keeps a truncated multi-byte identifier inside the byte cap", () => {
    const bounded = boundSampledIdentifier("\u{1F600}".repeat(200));

    expect(byteLength(bounded)).toBeLessThanOrEqual(
      MAX_SAMPLED_IDENTIFIER_BYTES
    );
    expect(bounded.endsWith(SAMPLED_IDENTIFIER_TRUNCATION_MARKER)).toBe(true);
    expect(bounded).not.toMatch(TRAILING_LONE_SURROGATE);
  });

  it("returns an identifier that fits the cap untouched, marker and all", () => {
    const exact = "s".repeat(MAX_SAMPLED_IDENTIFIER_BYTES);

    expect(boundSampledIdentifier(exact)).toBe(exact);
  });
});
