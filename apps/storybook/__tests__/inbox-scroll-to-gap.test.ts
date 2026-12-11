import { afterEach, describe, expect, it, vi } from "vitest";
import { fillScrollToGap } from "../stories/surfaces-v2/fixtures/inbox-scroll-to-gap";

const ORIGINAL = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTo");

afterEach(() => {
  vi.unstubAllGlobals();
  if (ORIGINAL) {
    Object.defineProperty(Element.prototype, "scrollTo", ORIGINAL);
  } else {
    Reflect.deleteProperty(Element.prototype, "scrollTo");
  }
});

describe("fillScrollToGap", () => {
  it("leaves an existing scrollTo alone and returns no cleanup", () => {
    const existing = vi.fn();
    Element.prototype.scrollTo = existing;
    expect(fillScrollToGap()).toBeUndefined();
    expect(Element.prototype.scrollTo).toBe(existing);
  });

  it("fills a missing scrollTo and its cleanup removes the fill", () => {
    Reflect.deleteProperty(Element.prototype, "scrollTo");
    const cleanup = fillScrollToGap();
    expect(typeof Element.prototype.scrollTo).toBe("function");
    expect(cleanup).toBeTypeOf("function");
    cleanup?.();
    expect(Object.hasOwn(Element.prototype, "scrollTo")).toBe(false);
  });

  it("does nothing where Element does not exist", () => {
    Reflect.deleteProperty(Element.prototype, "scrollTo");
    vi.stubGlobal("Element", undefined);
    expect(fillScrollToGap()).toBeUndefined();
    vi.unstubAllGlobals();
    expect(Object.hasOwn(Element.prototype, "scrollTo")).toBe(false);
  });
});
