import { describe, expect, it } from "vitest";
import {
  AgentComponentKind,
  isLocPerDollarVerifiableKind,
  LOC_PER_DOLLAR_VERIFIABLE_KINDS,
} from "./agent-component";

describe("isLocPerDollarVerifiableKind (FEA-4052)", () => {
  const VERIFIABLE: AgentComponentKind[] = [AgentComponentKind.Subagent];

  const NON_VERIFIABLE: AgentComponentKind[] = [
    AgentComponentKind.Skill,
    AgentComponentKind.Command,
    AgentComponentKind.Plugin,
    AgentComponentKind.Mcp,
    AgentComponentKind.Tool,
    AgentComponentKind.Orchestration,
    AgentComponentKind.Workflow,
    AgentComponentKind.Hook,
    AgentComponentKind.Config,
  ];

  it.each(VERIFIABLE)("treats %s as verifiable", (kind) => {
    expect(isLocPerDollarVerifiableKind(kind)).toBe(true);
    expect(LOC_PER_DOLLAR_VERIFIABLE_KINDS.has(kind)).toBe(true);
  });

  it.each(NON_VERIFIABLE)("treats %s as non-verifiable", (kind) => {
    expect(isLocPerDollarVerifiableKind(kind)).toBe(false);
    expect(LOC_PER_DOLLAR_VERIFIABLE_KINDS.has(kind)).toBe(false);
  });

  it("excludes skill and command from the LOC/$ gate (session-level attribution, whitlockk PR #3720)", () => {
    expect(isLocPerDollarVerifiableKind(AgentComponentKind.Skill)).toBe(false);
    expect(isLocPerDollarVerifiableKind(AgentComponentKind.Command)).toBe(
      false
    );
    expect(LOC_PER_DOLLAR_VERIFIABLE_KINDS.has(AgentComponentKind.Skill)).toBe(
      false
    );
    expect(
      LOC_PER_DOLLAR_VERIFIABLE_KINDS.has(AgentComponentKind.Command)
    ).toBe(false);
  });

  it("verifiable set is exactly {subagent}", () => {
    expect([...LOC_PER_DOLLAR_VERIFIABLE_KINDS]).toEqual([
      AgentComponentKind.Subagent,
    ]);
  });

  it("covers every AgentComponentKind exactly once across the two buckets", () => {
    const covered = new Set<AgentComponentKind>([
      ...VERIFIABLE,
      ...NON_VERIFIABLE,
    ]);
    const all = Object.values(AgentComponentKind);
    expect(covered.size).toBe(all.length);
    for (const kind of all) {
      expect(covered.has(kind)).toBe(true);
    }
  });
});
