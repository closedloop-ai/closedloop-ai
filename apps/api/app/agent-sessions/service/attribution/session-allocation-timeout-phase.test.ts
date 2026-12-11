import { describe, expect, it } from "vitest";
import {
  SessionAllocationBudgetExhaustedError,
  SessionAllocationStatementTimeoutError,
  SessionAllocationTimeoutPhase,
  sessionAllocationTimeoutPhase,
} from "./session-allocation-sql";

describe("sessionAllocationTimeoutPhase", () => {
  it("separates a budget exhausted before the statement from a cancelled statement", () => {
    expect(
      sessionAllocationTimeoutPhase(
        new SessionAllocationBudgetExhaustedError("deadline passed")
      )
    ).toBe(SessionAllocationTimeoutPhase.BeforeStatement);
    expect(
      sessionAllocationTimeoutPhase(
        new SessionAllocationStatementTimeoutError("cancelled")
      )
    ).toBe(SessionAllocationTimeoutPhase.Statement);
  });

  it("reports no phase for an error that is not a timeout", () => {
    expect(sessionAllocationTimeoutPhase(new Error("boom"))).toBeNull();
    expect(sessionAllocationTimeoutPhase(undefined)).toBeNull();
  });
});
