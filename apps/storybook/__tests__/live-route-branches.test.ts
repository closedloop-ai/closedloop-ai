import { GRID_TABLE_V2_NARROW_VIEWPORT_QUERY } from "@repo/design-system/lib/grid-table-v2-responsive";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { narrowStoryViewport } from "../stories/surfaces-v2/live-route";

let innerWidth: PropertyDescriptor | undefined;
let matchMedia: PropertyDescriptor | undefined;
let visualViewport: PropertyDescriptor | undefined;
let windowPrototype: object | null;

beforeEach(() => {
  innerWidth = Object.getOwnPropertyDescriptor(window, "innerWidth");
  matchMedia = Object.getOwnPropertyDescriptor(window, "matchMedia");
  visualViewport = Object.getOwnPropertyDescriptor(window, "visualViewport");
  windowPrototype = Object.getPrototypeOf(window);
});

afterEach(() => {
  vi.unstubAllEnvs();
  Object.setPrototypeOf(window, windowPrototype);
  for (const [key, descriptor] of [
    ["innerWidth", innerWidth],
    ["matchMedia", matchMedia],
    ["visualViewport", visualViewport],
  ] as const) {
    if (descriptor) {
      Object.defineProperty(window, key, descriptor);
    } else {
      Reflect.deleteProperty(window, key);
    }
  }
});

describe("narrowStoryViewport", () => {
  it("leaves the window alone outside the test mode", () => {
    vi.stubEnv("MODE", "development");
    const before = window.innerWidth;
    const beforeVisualViewport = window.visualViewport;
    const restore = narrowStoryViewport();
    expect(window.innerWidth).toBe(before);
    expect(window.visualViewport).toBe(beforeVisualViewport);
    restore();
    expect(window.innerWidth).toBe(before);
  });

  it("deletes the overrides on restore when the window had no own properties", () => {
    const fallbackMatchMedia = (query: string) =>
      ({ matches: false, media: query }) as MediaQueryList;
    Reflect.deleteProperty(window, "innerWidth");
    Reflect.deleteProperty(window, "matchMedia");
    Reflect.deleteProperty(window, "visualViewport");
    Object.setPrototypeOf(
      window,
      Object.create(Object.getPrototypeOf(window), {
        matchMedia: { configurable: true, value: fallbackMatchMedia },
      })
    );
    const restore = narrowStoryViewport();
    expect(window.innerWidth).toBe(390);
    expect(window.matchMedia(GRID_TABLE_V2_NARROW_VIEWPORT_QUERY).matches).toBe(
      true
    );
    expect(window.visualViewport).toMatchObject({
      height: window.innerHeight,
      offsetLeft: 0,
      offsetTop: 0,
      pageLeft: 0,
      pageTop: 0,
      scale: 1,
      width: 390,
    });

    restore();
    expect(Object.hasOwn(window, "innerWidth")).toBe(false);
    expect(Object.hasOwn(window, "matchMedia")).toBe(false);
    expect(Object.hasOwn(window, "visualViewport")).toBe(false);
  });
});
