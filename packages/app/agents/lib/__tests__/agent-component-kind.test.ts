import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { describe, expect, it } from "vitest";

describe("AgentComponentKind — Plugin value T-18.1(b)", () => {
  it("AgentComponentKind.Plugin === 'plugin'", () => {
    expect(AgentComponentKind.Plugin).toBe("plugin");
  });

  it("AgentComponentKind has no Pack / pack entry (vocabulary deprecated, AC-026)", () => {
    const values = Object.values(AgentComponentKind) as string[];
    expect(values).not.toContain("pack");
    expect(values).not.toContain("Pack");
  });

  it("AgentComponentKind keys have no Pack entry", () => {
    const keys = Object.keys(AgentComponentKind);
    expect(keys).not.toContain("Pack");
  });

  it("all expected AgentComponentKind values are present", () => {
    expect(AgentComponentKind.Subagent).toBe("subagent");
    expect(AgentComponentKind.Command).toBe("command");
    expect(AgentComponentKind.Skill).toBe("skill");
    expect(AgentComponentKind.Workflow).toBe("workflow");
    expect(AgentComponentKind.Mcp).toBe("mcp");
    expect(AgentComponentKind.Hook).toBe("hook");
    expect(AgentComponentKind.Config).toBe("config");
    expect(AgentComponentKind.Plugin).toBe("plugin");
    expect(AgentComponentKind.Tool).toBe("tool");
    expect(AgentComponentKind.Orchestration).toBe("orchestration");
  });

  it("AgentComponentKind has exactly 10 values (Plugin + Tool + Orchestration, no extras)", () => {
    expect(Object.keys(AgentComponentKind)).toHaveLength(10);
  });
});
