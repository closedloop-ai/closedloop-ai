import { describe, expect, it } from "vitest";
import { AgentComponentKind, PLUGIN_CHILD_KINDS } from "../agent-component";

describe("PLUGIN_CHILD_KINDS", () => {
  it("carries exactly the four invocation-carrying child kinds", () => {
    expect([...PLUGIN_CHILD_KINDS]).toEqual([
      AgentComponentKind.Skill,
      AgentComponentKind.Command,
      AgentComponentKind.Subagent,
      AgentComponentKind.Mcp,
    ]);
  });

  it("holds only real AgentComponentKind members", () => {
    const known = new Set<string>(Object.values(AgentComponentKind));
    for (const kind of PLUGIN_CHILD_KINDS) {
      expect(known.has(kind)).toBe(true);
    }
  });

  it("never includes the plugin kind itself", () => {
    expect([...PLUGIN_CHILD_KINDS]).not.toContain(AgentComponentKind.Plugin);
  });
});
