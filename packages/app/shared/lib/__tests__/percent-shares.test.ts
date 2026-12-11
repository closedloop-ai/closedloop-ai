import { describe, expect, it } from "vitest";
import { largestRemainderPercents } from "../percent-shares";

const sum = (values: readonly number[]): number =>
  values.reduce((total, value) => total + value, 0);

describe("largestRemainderPercents", () => {
  it("totals exactly 100 for three equal shares", () => {
    const percents = largestRemainderPercents([1, 1, 1], 3);
    expect(sum(percents)).toBe(100);
    expect(percents).toEqual([34, 33, 33]);
  });

  it("totals exactly 100 for six equal shares", () => {
    const percents = largestRemainderPercents([1, 1, 1, 1, 1, 1], 6);
    expect(sum(percents)).toBe(100);
  });

  it("leaves already-exact shares untouched", () => {
    expect(largestRemainderPercents([3, 1], 4)).toEqual([75, 25]);
  });

  it("keeps one entry per value, including zero-valued rows", () => {
    const percents = largestRemainderPercents([2, 0, 1], 3);
    expect(percents).toHaveLength(3);
    expect(percents[1]).toBe(0);
    expect(sum(percents)).toBe(100);
  });

  it("returns zeros when the total is not positive", () => {
    expect(largestRemainderPercents([0, 0], 0)).toEqual([0, 0]);
    expect(largestRemainderPercents([1, 2], -5)).toEqual([0, 0]);
  });

  it("returns nothing for no values", () => {
    expect(largestRemainderPercents([], 10)).toEqual([]);
  });

  it("still returns non-negative shares when a value is negative", () => {
    expect(largestRemainderPercents([-1, 2], 1)).toEqual([0, 100]);
  });
});
