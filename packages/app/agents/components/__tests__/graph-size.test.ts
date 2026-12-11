import { resolveGraphSize } from "@repo/design-system/components/ui/primitives/graph";
import { describe, expect, it } from "vitest";

describe("resolveGraphSize", () => {
  const current = { width: 640, height: 340 };

  it("adopts the observed container box, bounding the graph to its card", () => {
    expect(resolveGraphSize({ width: 800, height: 300 }, current)).toEqual({
      width: 800,
      height: 300,
    });
  });

  it("floors a very short card at the minimum height", () => {
    expect(resolveGraphSize({ width: 500, height: 40 }, current)).toEqual({
      width: 500,
      height: 180,
    });
  });

  it("keeps the current dimension when the observed one is non-positive", () => {
    expect(resolveGraphSize({ width: 0, height: 0 }, current)).toBe(current);
    expect(resolveGraphSize({ width: 900, height: 0 }, current)).toEqual({
      width: 900,
      height: 340,
    });
  });

  it("returns the same reference when nothing changed (stable state updates)", () => {
    expect(resolveGraphSize({ width: 640, height: 340 }, current)).toBe(
      current
    );
  });
});
