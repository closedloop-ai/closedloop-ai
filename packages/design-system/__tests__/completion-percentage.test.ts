import { resolveCompletionDisplay } from "@closedloop-ai/design-system/lib/completion-percentage";
import { describe, expect, it } from "vitest";

describe("resolveCompletionDisplay", () => {
  it("reserves 100 for a genuinely exhausted population", () => {
    expect(resolveCompletionDisplay(100).percentage).toBe(100);
    expect(resolveCompletionDisplay(100).isComplete).toBe(true);
  });

  it("does not let a partial percentage round up into 100", () => {
    expect(resolveCompletionDisplay(99.5).percentage).toBe(99);
    expect(resolveCompletionDisplay(99.6).percentage).toBe(99);
    expect(resolveCompletionDisplay(99.9).percentage).toBe(99);
  });

  it("calls none of those partial values complete", () => {
    expect(resolveCompletionDisplay(99.5).isComplete).toBe(false);
    expect(resolveCompletionDisplay(99.6).isComplete).toBe(false);
    expect(resolveCompletionDisplay(99.9).isComplete).toBe(false);
  });

  it("reserves 0 for a population nothing has started on", () => {
    expect(resolveCompletionDisplay(0).percentage).toBe(0);
  });

  it("rounds the mid-range rather than flooring it", () => {
    expect(resolveCompletionDisplay(66.666).percentage).toBe(67);
    expect(resolveCompletionDisplay(77.777).percentage).toBe(78);
    expect(resolveCompletionDisplay(49.5).percentage).toBe(50);
  });

  it("reports a sub-1% fraction as 0 rather than inventing a 1", () => {
    expect(resolveCompletionDisplay(0.4).percentage).toBe(0);
    expect(resolveCompletionDisplay(0.1).percentage).toBe(0);
    expect(resolveCompletionDisplay(0.4).clamped).toBe(0.4);
    expect(resolveCompletionDisplay(0.4).isComplete).toBe(false);
  });

  it("refuses a non-finite value instead of rendering it", () => {
    for (const value of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ]) {
      const display = resolveCompletionDisplay(value);
      expect(display.percentage).toBe(0);
      expect(display.clamped).toBe(0);
      expect(display.isComplete).toBe(false);
      expect(Number.isFinite(display.clamped)).toBe(true);
      expect(Number.isFinite(display.percentage)).toBe(true);
    }
  });

  it("reads back whole percentages unchanged", () => {
    expect(resolveCompletionDisplay(0).percentage).toBe(0);
    expect(resolveCompletionDisplay(20).percentage).toBe(20);
    expect(resolveCompletionDisplay(45).percentage).toBe(45);
    expect(resolveCompletionDisplay(70).percentage).toBe(70);
    expect(resolveCompletionDisplay(99).percentage).toBe(99);
    expect(resolveCompletionDisplay(100).percentage).toBe(100);
  });

  it("keeps the completeness predicate and the number in agreement", () => {
    for (const value of [
      0,
      0.4,
      20,
      49.5,
      66.6,
      99,
      99.5,
      99.6,
      99.9,
      100,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ]) {
      const { isComplete, percentage } = resolveCompletionDisplay(value);
      expect(percentage === 100).toBe(isComplete);
    }
  });

  it("resolves out-of-range input to the end it overshoots", () => {
    expect(resolveCompletionDisplay(140).percentage).toBe(100);
    expect(resolveCompletionDisplay(140).isComplete).toBe(true);
    expect(resolveCompletionDisplay(-20).percentage).toBe(0);
    expect(resolveCompletionDisplay(-20).isComplete).toBe(false);
  });
});
