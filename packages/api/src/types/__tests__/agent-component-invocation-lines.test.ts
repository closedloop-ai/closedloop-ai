import { describe, expect, it } from "vitest";
import {
  AGENT_COMPONENT_INVOCATION_MAX_LINES,
  InvocationLocPerDollarUncoveredOperand,
  isValidInvocationLineCount,
  reconcileAttributedInvocationLines,
  resolveInvocationLocPerDollar,
} from "../agent-component-invocation-lines.ts";

describe("isValidInvocationLineCount", () => {
  it("admits a whole non-negative count, zero included", () => {
    expect(isValidInvocationLineCount(0)).toBe(true);
    expect(isValidInvocationLineCount(42)).toBe(true);
  });

  it.each([
    ["fractional", 1.5],
    ["negative", -1],
    ["NaN", Number.NaN],
    ["positive infinity", Number.POSITIVE_INFINITY],
    ["negative infinity", Number.NEGATIVE_INFINITY],
    ["past the safe-integer ceiling", AGENT_COMPONENT_INVOCATION_MAX_LINES + 2],
    ["a blank string a raw SQLite cell hands back", ""],
    ["a numeric string", "7"],
    ["null", null],
    ["undefined", undefined],
  ])("rejects %s", (_label, value) => {
    expect(isValidInvocationLineCount(value)).toBe(false);
  });
});

describe("reconcileAttributedInvocationLines", () => {
  it("attributes joinable calls, counts unjoinable ones, and publishes the residual", () => {
    const result = reconcileAttributedInvocationLines(
      [
        { providerToolUseId: "toolu_a", linesAdded: 10, linesRemoved: 3 },
        { providerToolUseId: null, linesAdded: 4, linesRemoved: 1 },
      ],
      { linesAdded: 20, linesRemoved: 5 }
    );
    expect(result.attributedAdded).toBe(10);
    expect(result.attributedRemoved).toBe(3);
    expect(result.attributedCalls).toBe(1);
    expect(result.unjoinableCalls).toBe(1);
    expect(result.residualAdded).toBe(10);
    expect(result.residualRemoved).toBe(2);
  });

  it("reports an unknown session total as unknown, never as a zero residual", () => {
    const result = reconcileAttributedInvocationLines(
      [{ providerToolUseId: "toolu_a", linesAdded: 10, linesRemoved: 3 }],
      null
    );
    expect(result.sessionLinesKnown).toBe(false);
    expect(result.residualAdded).toBeNull();
    expect(result.residualRemoved).toBeNull();
    expect(result.attributedAdded).toBe(10);
  });

  it("degrades a session with no measurement at all to unknown", () => {
    const result = reconcileAttributedInvocationLines([], null);
    expect(result.sessionLinesKnown).toBe(false);
    expect(result.residualAdded).toBeNull();
    expect(result.attributedCalls).toBe(0);
    expect(result.unjoinableCalls).toBe(0);
  });

  it("does not attribute or count a call whose delta is impossible", () => {
    const result = reconcileAttributedInvocationLines(
      [{ providerToolUseId: "toolu_a", linesAdded: 1.5, linesRemoved: 3 }],
      { linesAdded: 8, linesRemoved: 3 }
    );
    expect(result.attributedCalls).toBe(0);
    expect(result.unjoinableCalls).toBe(0);
    expect(result.residualAdded).toBe(8);
  });
});

describe("resolveInvocationLocPerDollar", () => {
  it("divides when both operands are covered", () => {
    expect(
      resolveInvocationLocPerDollar({ lines: 500, costUsd: 2 })
    ).toStrictEqual({ state: "resolved", locPerDollar: 250 });
  });

  it("names cost when the lines resolved and the spend did not", () => {
    expect(
      resolveInvocationLocPerDollar({ lines: 500, costUsd: null })
    ).toStrictEqual({
      state: "suppressed",
      uncoveredOperand: InvocationLocPerDollarUncoveredOperand.Cost,
    });
  });

  it("names lines when the spend resolved and the lines did not", () => {
    expect(
      resolveInvocationLocPerDollar({ lines: null, costUsd: 12.5 })
    ).toStrictEqual({
      state: "suppressed",
      uncoveredOperand: InvocationLocPerDollarUncoveredOperand.Lines,
    });
  });

  it("separates a measured zero denominator from an absent one", () => {
    expect(
      resolveInvocationLocPerDollar({ lines: 500, costUsd: 0 })
    ).toStrictEqual({ state: "undefinedRatio", reason: "zero_cost" });
    expect(
      resolveInvocationLocPerDollar({ lines: 500, costUsd: null })
    ).toStrictEqual({
      state: "suppressed",
      uncoveredOperand: InvocationLocPerDollarUncoveredOperand.Cost,
    });
  });

  it("rejects a line count past the int4 ceiling the column can hold", () => {
    expect(
      isValidInvocationLineCount(AGENT_COMPONENT_INVOCATION_MAX_LINES)
    ).toBe(true);
    expect(isValidInvocationLineCount(2_147_483_648)).toBe(false);
  });
});
