import { largestRemainderAllocate } from "@repo/app/shared/lib/largest-remainder";
import { describe, expect, it } from "vitest";

const sum = (values: readonly number[]): number =>
  values.reduce((total, value) => total + value, 0);

const isWholeNonNegative = (value: number): boolean =>
  Number.isInteger(value) && value >= 0;

describe("largestRemainderAllocate", () => {
  it("floors every part and hands the leftover units to the largest remainders", () => {
    expect(largestRemainderAllocate([33.3, 33.3, 33.4], 100)).toEqual([
      33, 33, 34,
    ]);
  });

  it("returns whole non-negative units, one per part, summing to exactly the target", () => {
    for (let rows = 1; rows <= 12; rows += 1) {
      const raw = Array.from(
        { length: rows },
        (_, index) => (index + 1) * 1.7 + 0.35
      );
      const target = Math.round(sum(raw));

      const units = largestRemainderAllocate(raw, target);

      expect(units).toHaveLength(rows);
      expect(units.every(isWholeNonNegative)).toBe(true);
      expect(sum(units)).toBe(target);
    }
  });

  it("breaks a SURPLUS remainder tie toward the larger raw value", () => {
    expect(largestRemainderAllocate([1.5, 2.5], 4)).toEqual([1, 3]);
    expect(largestRemainderAllocate([2.5, 1.5], 4)).toEqual([3, 1]);
  });

  it("breaks a DEFICIT remainder tie by taking from the smaller raw value", () => {
    expect(largestRemainderAllocate([1.5, 2.5], 2)).toEqual([0, 2]);
    expect(largestRemainderAllocate([2.5, 1.5], 2)).toEqual([2, 0]);
  });

  it("wraps the surplus round-robin when the leftover exceeds the row count", () => {
    expect(largestRemainderAllocate([0, 0], 7)).toEqual([4, 3]);
    expect(sum(largestRemainderAllocate([0.5, 0.25, 0.25], 10))).toBe(10);
  });

  it("reclaims a deficit from the smallest remainders without taking a row below zero", () => {
    const units = largestRemainderAllocate([5, 5], 3);

    expect(sum(units)).toBe(3);
    expect(units.every(isWholeNonNegative)).toBe(true);
    expect(units).toEqual([3, 0]);
  });

  it("stops at zero when the rows cannot absorb the whole deficit", () => {
    expect(largestRemainderAllocate([1, 1], -50)).toEqual([0, 0]);
    expect(largestRemainderAllocate([0, 0], -1)).toEqual([0, 0]);
  });

  it("clamps a non-finite or non-positive part to zero rather than propagating it", () => {
    expect(largestRemainderAllocate([Number.NaN, -3, 2], 2)).toEqual([0, 0, 2]);
    expect(largestRemainderAllocate([Number.POSITIVE_INFINITY, 4], 4)).toEqual([
      0, 4,
    ]);
  });

  it("rounds a fractional target before allocating against it", () => {
    expect(sum(largestRemainderAllocate([1.2, 1.2], 3.6))).toBe(4);
    expect(sum(largestRemainderAllocate([1.2, 1.2], 3.4))).toBe(3);
  });

  it("returns nothing for no parts, whatever the target", () => {
    expect(largestRemainderAllocate([], 0)).toEqual([]);
    expect(largestRemainderAllocate([], 25)).toEqual([]);
    expect(largestRemainderAllocate([], -25)).toEqual([]);
  });
});
