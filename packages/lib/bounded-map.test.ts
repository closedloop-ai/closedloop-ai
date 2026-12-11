import { describe, expect, it } from "vitest";
import { BoundedMap } from "./bounded-map";

describe("BoundedMap", () => {
  it("rejects every cap it cannot honor", () => {
    for (const cap of [
      0,
      -1,
      -10_000,
      0.5,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1,
    ]) {
      expect(() => new BoundedMap<string, number>(cap), `cap ${cap}`).toThrow(
        RangeError
      );
    }
  });

  it("accepts the smallest and largest caps it can honor, and bounds at both", () => {
    const smallest = new BoundedMap<string, number>(1);
    smallest.set("a", 1);
    smallest.set("b", 2);
    expect([...smallest.entries()]).toEqual([["b", 2]]);

    const largest = new BoundedMap<string, number>(Number.MAX_SAFE_INTEGER);
    largest.set("a", 1);
    largest.set("b", 2);
    expect(largest.size).toBe(2);
  });

  it("holds each instance's cap independently", () => {
    const tight = new BoundedMap<string, number>(2);
    const loose = new BoundedMap<string, number>(5);

    for (const [index, key] of ["a", "b", "c", "d", "e"].entries()) {
      tight.set(key, index);
      loose.set(key, index);
    }

    expect([...tight.entries()]).toEqual([
      ["d", 3],
      ["e", 4],
    ]);
    expect([...loose.keys()]).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("evicts the oldest write once the cap is reached, keeping the newest", () => {
    const map = new BoundedMap<string, number>(3);
    for (const [index, key] of ["a", "b", "c", "d", "e"].entries()) {
      map.set(key, index);
    }
    expect([...map.entries()]).toEqual([
      ["c", 2],
      ["d", 3],
      ["e", 4],
    ]);
  });

  it("re-writing a key at capacity refreshes it and evicts nothing", () => {
    const map = new BoundedMap<string, number>(3);
    map.set("a", 1);
    map.set("b", 2);
    map.set("c", 3);
    map.set("b", 9);
    expect([...map.keys()]).toEqual(["a", "c", "b"]);

    map.set("d", 4);
    expect([...map.entries()]).toEqual([
      ["c", 3],
      ["b", 9],
      ["d", 4],
    ]);
  });

  it("never exceeds its cap under repeated insertion", () => {
    const map = new BoundedMap<number, number>(3);
    for (let value = 0; value < 100; value += 1) {
      map.set(value, value);
      expect(map.size).toBeLessThanOrEqual(3);
    }
    expect([...map.keys()]).toEqual([97, 98, 99]);
  });

  it("evicts an `undefined` key rather than growing past the cap", () => {
    const map = new BoundedMap<string | undefined, number>(2);
    map.set(undefined, 0);
    map.set("a", 1);
    map.set("b", 2);
    expect(map.size).toBe(2);
    expect(map.has(undefined)).toBe(false);
    expect([...map.keys()]).toEqual(["a", "b"]);
  });
});
