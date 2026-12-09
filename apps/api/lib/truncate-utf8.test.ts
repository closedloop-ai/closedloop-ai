import { describe, expect, it } from "vitest";
import { truncateToUtf8Bytes } from "./truncate-utf8";

describe("truncateToUtf8Bytes", () => {
  it("returns text under the budget untouched", () => {
    const result = truncateToUtf8Bytes("hello", 1024);

    expect(result).toEqual({
      text: "hello",
      byteLength: 5,
      originalByteLength: 5,
      truncated: false,
    });
  });

  it("treats a budget equal to the byte length as fitting", () => {
    const result = truncateToUtf8Bytes("hello", 5);

    expect(result.truncated).toBe(false);
    expect(result.text).toBe("hello");
  });

  it("measures multibyte text in bytes, not UTF-16 code units", () => {
    const result = truncateToUtf8Bytes("漢字漢字", 6);

    expect(result.originalByteLength).toBe(12);
    expect(result.truncated).toBe(true);
    expect(result.text).toBe("漢字");
    expect(result.byteLength).toBe(6);
  });

  it("drops a whole character rather than cutting one in half", () => {
    const result = truncateToUtf8Bytes("漢字漢字", 7);

    expect(result.text).toBe("漢字");
    expect(result.byteLength).toBe(6);
  });

  it("never emits a lone surrogate when the cut lands inside an astral character", () => {
    const result = truncateToUtf8Bytes("ab😀", 4);

    expect(result.text).toBe("ab");
    expect(Buffer.from(result.text, "utf8").toString("utf8")).toBe(result.text);
  });

  it("keeps an astral character that fits whole", () => {
    const result = truncateToUtf8Bytes("ab😀", 6);

    expect(result.text).toBe("ab😀");
    expect(result.truncated).toBe(false);
  });

  it("clamps a negative budget to empty rather than slicing backwards", () => {
    const result = truncateToUtf8Bytes("漢字漢字", -1);

    expect(result.text).toBe("");
    expect(result.byteLength).toBe(0);
    expect(result.truncated).toBe(true);
    expect(result.originalByteLength).toBe(12);
  });

  it("floors a fractional budget instead of splitting a character", () => {
    const result = truncateToUtf8Bytes("漢字漢字", 7.5);

    expect(result.text).toBe("漢字");
    expect(result.byteLength).toBe(6);
    expect(Buffer.from(result.text, "utf8").toString("utf8")).toBe(result.text);
  });

  it("reports the pre-truncation byte length so callers can log the real size", () => {
    const result = truncateToUtf8Bytes("漢".repeat(100), 30);

    expect(result.originalByteLength).toBe(300);
    expect(result.byteLength).toBe(30);
  });
});
