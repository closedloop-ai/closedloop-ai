import { normalizedEventKey } from "@closedloop-ai/design-system/lib/keyboard-event-key";
import { describe, expect, it } from "vitest";

describe("normalizedEventKey", () => {
  it("lowercases a real key so a chord matches regardless of Shift or CapsLock", () => {
    expect(normalizedEventKey({ key: "K" })).toBe("k");
    expect(normalizedEventKey({ key: "k" })).toBe("k");
    expect(normalizedEventKey({ key: "ArrowDown" })).toBe("arrowdown");
  });

  it("answers null for every non-string a synthetic event can carry", () => {
    expect(normalizedEventKey({ key: undefined })).toBeNull();
    expect(normalizedEventKey({ key: null })).toBeNull();
    expect(normalizedEventKey({ key: 42 })).toBeNull();
    expect(normalizedEventKey({ key: true })).toBeNull();
    expect(normalizedEventKey({ key: {} })).toBeNull();
    expect(normalizedEventKey({ key: ["k"] })).toBeNull();
    expect(normalizedEventKey({ key: Symbol("k") })).toBeNull();
    expect(normalizedEventKey({})).toBeNull();
  });

  it("keeps an empty-string key distinguishable from an absent one", () => {
    expect(normalizedEventKey({ key: "" })).toBe("");
    expect(normalizedEventKey({ key: undefined })).toBeNull();
  });
});
