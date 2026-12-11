import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { InvocationLocPerDollarUncoveredOperand } from "@repo/api/src/types/agent-component-invocation-lines";
import { LOC_SOURCE_GIT } from "@repo/api/src/utils/session-loc";
import { describe, expect, it } from "vitest";
import {
  locPerDollarUncoveredOperand,
  type SessionLocCost,
} from "../loc-per-dollar";

const SESSION = "session-zero-cost";

function locCost(
  loc: number,
  cost: number,
  costMeasured: boolean
): SessionLocCost {
  return {
    branch: null,
    cost,
    costMeasured,
    loc,
    locSource: LOC_SOURCE_GIT,
    repositoryFullName: null,
    tokens: null,
  };
}

describe("locPerDollarUncoveredOperand — measured zero cost", () => {
  it("names nothing when a verifiable kind's spend was MEASURED at exactly $0", () => {
    expect(
      locPerDollarUncoveredOperand(
        AgentComponentKind.Subagent,
        [SESSION],
        new Map([[SESSION, locCost(120, 0, true)]])
      )
    ).toBeUndefined();
  });

  it("names cost when the spend was never measured at all", () => {
    expect(
      locPerDollarUncoveredOperand(
        AgentComponentKind.Subagent,
        [SESSION],
        new Map([[SESSION, locCost(120, 0, false)]])
      )
    ).toBe(InvocationLocPerDollarUncoveredOperand.Cost);
  });

  it("still names lines when the measured $0 session produced none", () => {
    expect(
      locPerDollarUncoveredOperand(
        AgentComponentKind.Subagent,
        [SESSION],
        new Map([[SESSION, locCost(0, 0, true)]])
      )
    ).toBe(InvocationLocPerDollarUncoveredOperand.Lines);
  });
});
