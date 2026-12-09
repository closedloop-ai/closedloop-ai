import { describe, expect, it } from "vitest";
import { BranchCommentsBudget } from "../branch.ts";
import { trimBranchPrCommentBody } from "../branch-comments-budget.ts";

describe("trimBranchPrCommentBody", () => {
  const MAX = BranchCommentsBudget.MaxBodyBytes;

  it("returns the identical string with truncated:false when under the cap", () => {
    const body = "hello world";
    const result = trimBranchPrCommentBody(body);

    expect(result.body).toBe(body);
    expect(result.truncated).toBe(false);
  });

  it("returns the identical string when exactly at MaxBodyBytes (ASCII)", () => {
    const body = "a".repeat(MAX);
    const result = trimBranchPrCommentBody(body);

    expect(result.body).toBe(body);
    expect(result.truncated).toBe(false);
    expect(new TextEncoder().encode(result.body).byteLength).toBe(MAX);
  });

  it("returns the identical string when exactly at MaxBodyBytes (single-byte boundary)", () => {
    const body = "x".repeat(MAX);
    const result = trimBranchPrCommentBody(body);

    expect(result.truncated).toBe(false);
    expect(result.body).toBe(body);
  });

  it("truncates a one-byte-over ASCII body to exactly MaxBodyBytes", () => {
    const body = "a".repeat(MAX + 1);
    const result = trimBranchPrCommentBody(body);

    expect(result.truncated).toBe(true);
    const bytes = new TextEncoder().encode(result.body).byteLength;
    expect(bytes).toBe(MAX);
    expect(result.body).toBe("a".repeat(MAX));
  });

  it("truncates 65,536 CJK characters and the result is valid UTF-8 ≤ MaxBodyBytes", () => {
    const body = "中".repeat(65_536);
    const result = trimBranchPrCommentBody(body);

    expect(result.truncated).toBe(true);
    const bytes = new TextEncoder().encode(result.body).byteLength;
    expect(bytes).toBeLessThanOrEqual(MAX);
    expect(bytes).toBe(16_383);
    expect(result.body).toBe("中".repeat(5461));
    expect(result.body).not.toContain("�");
  });

  it("truncates 32,768 astral emoji and the result is valid UTF-8 ≤ MaxBodyBytes", () => {
    const body = "😀".repeat(32_768);
    const result = trimBranchPrCommentBody(body);

    expect(result.truncated).toBe(true);
    const bytes = new TextEncoder().encode(result.body).byteLength;
    expect(bytes).toBeLessThanOrEqual(MAX);
    expect(bytes).toBe(MAX);
    expect(result.body).toBe("😀".repeat(4096));
    expect(result.body).not.toContain("�");
  });

  it("does not split a 3-byte CJK char straddling the cap", () => {
    const prefix = "a".repeat(MAX - 2);
    const body = `${prefix}中`;
    const result = trimBranchPrCommentBody(body);

    expect(result.truncated).toBe(true);
    const bytes = new TextEncoder().encode(result.body).byteLength;
    expect(bytes).toBeLessThanOrEqual(MAX);
    expect(result.body).toBe(prefix);
    expect(bytes).toBe(MAX - 2);
    expect(result.body).not.toContain("�");
  });

  it("does not split a 4-byte emoji straddling the cap", () => {
    const prefix = "a".repeat(MAX - 1);
    const body = `${prefix}😀`;
    const result = trimBranchPrCommentBody(body);

    expect(result.truncated).toBe(true);
    const bytes = new TextEncoder().encode(result.body).byteLength;
    expect(bytes).toBeLessThanOrEqual(MAX);
    expect(result.body).toBe(prefix);
    expect(bytes).toBe(MAX - 1);
    expect(result.body).not.toContain("�");
  });

  it("truncates a mixed ASCII/CJK/emoji body without producing replacement chars", () => {
    const unit = "a中😀";
    const body = unit.repeat(20_000);
    const result = trimBranchPrCommentBody(body);

    expect(result.truncated).toBe(true);
    const bytes = new TextEncoder().encode(result.body).byteLength;
    expect(bytes).toBeLessThanOrEqual(MAX);
    expect(result.body).not.toContain("�");
  });

  it("handles the empty string", () => {
    const result = trimBranchPrCommentBody("");
    expect(result.body).toBe("");
    expect(result.truncated).toBe(false);
  });

  it("keeps a leading BOM when the body is truncated", () => {
    const body = `\uFEFF${"a".repeat(MAX + 10)}`;
    const result = trimBranchPrCommentBody(body);

    expect(result.truncated).toBe(true);
    expect(result.body.codePointAt(0)).toBe("\uFEFF".codePointAt(0));
    expect(result.body).toBe(`\uFEFF${"a".repeat(MAX - 3)}`);
    expect(
      new TextEncoder().encode(result.body).byteLength
    ).toBeLessThanOrEqual(MAX);
  });

  it("keeps a retained lone surrogate rather than folding it to U+FFFD", () => {
    const body = `\uD800${"b".repeat(MAX + 10)}`;
    const result = trimBranchPrCommentBody(body);

    expect(result.truncated).toBe(true);
    expect(result.body.charCodeAt(0)).toBe("\uD800".charCodeAt(0));
    expect(result.body).not.toContain("\uFFFD");
    expect(result.body).toBe(`\uD800${"b".repeat(MAX - 3)}`);
    expect(
      new TextEncoder().encode(result.body).byteLength
    ).toBeLessThanOrEqual(MAX);
  });

  it("charges an unpaired surrogate 3 bytes, matching TextEncoder", () => {
    const body = "\uD800".repeat(MAX);
    const result = trimBranchPrCommentBody(body);

    expect(result.truncated).toBe(true);
    expect(
      new TextEncoder().encode(result.body).byteLength
    ).toBeLessThanOrEqual(MAX);
    expect(result.body.length).toBe(Math.floor(MAX / 3));
  });
});
