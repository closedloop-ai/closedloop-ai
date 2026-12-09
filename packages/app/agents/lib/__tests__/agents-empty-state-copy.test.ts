import {
  AgentComponentKind,
  Harness,
} from "@repo/api/src/types/agent-component";
import {
  type AgentComponentFilters,
  DEFAULT_AGENT_COMPONENT_FILTERS,
} from "@repo/api/src/utils/agent-component-reduce";
import { describe, expect, it } from "vitest";
import { DateRange } from "../../../shared/lib/format-utils";
import {
  emptyStateMessage,
  pluginHarnessScope,
} from "../agents-empty-state-copy";

const ALL_TYPES = "all" as const;

function filtersWith(
  overrides: Partial<AgentComponentFilters>
): AgentComponentFilters {
  return { ...DEFAULT_AGENT_COMPONENT_FILTERS, ...overrides };
}

describe("pluginHarnessScope", () => {
  it("names the harness when a single harness facet is the ONLY narrowing on the Plugins tab", () => {
    expect(
      pluginHarnessScope(
        AgentComponentKind.Plugin,
        filtersWith({ harnesses: [Harness.Claude] })
      )
    ).toBe("Claude");
    expect(
      pluginHarnessScope(
        AgentComponentKind.Plugin,
        filtersWith({ harnesses: [Harness.Codex] })
      )
    ).toBe("Codex");
  });

  it("claims no scope with no harness facet (inventory spans every harness)", () => {
    expect(
      pluginHarnessScope(AgentComponentKind.Plugin, filtersWith({}))
    ).toBeUndefined();
  });

  it("claims no scope with several harnesses selected (no single harness to name)", () => {
    expect(
      pluginHarnessScope(
        AgentComponentKind.Plugin,
        filtersWith({ harnesses: [Harness.Claude, Harness.Codex] })
      )
    ).toBeUndefined();
  });

  it("claims no scope for a lone `Both` facet — 'Multiple harnesses' is not one nameable harness (FEA-4086)", () => {
    expect(
      pluginHarnessScope(
        AgentComponentKind.Plugin,
        filtersWith({ harnesses: [Harness.Both] })
      )
    ).toBeUndefined();
  });

  it("treats a whitespace-only search box as no search (parity with filterAgentComponentRows)", () => {
    expect(
      pluginHarnessScope(
        AgentComponentKind.Plugin,
        filtersWith({ harnesses: [Harness.Claude], search: "   " })
      )
    ).toBe("Claude");
  });

  it("claims no scope when another facet or search also narrows the view", () => {
    expect(
      pluginHarnessScope(
        AgentComponentKind.Plugin,
        filtersWith({ harnesses: [Harness.Claude], collaborators: ["alice"] })
      )
    ).toBeUndefined();
    expect(
      pluginHarnessScope(
        AgentComponentKind.Plugin,
        filtersWith({ harnesses: [Harness.Claude], search: "foo" })
      )
    ).toBeUndefined();
  });

  it("claims no scope on any tab other than Plugins", () => {
    expect(
      pluginHarnessScope(
        AgentComponentKind.Mcp,
        filtersWith({ harnesses: [Harness.Claude] })
      )
    ).toBeUndefined();
    expect(
      pluginHarnessScope(
        ALL_TYPES,
        filtersWith({ harnesses: [Harness.Claude] })
      )
    ).toBeUndefined();
  });
});

describe("emptyStateMessage (Plugins tab honesty)", () => {
  it("says nothing is installed on an empty Plugins tab with no narrowing", () => {
    expect(
      emptyStateMessage(
        AgentComponentKind.Plugin,
        DateRange.AllTime,
        false,
        true,
        undefined
      )
    ).toBe("No plugins installed.");
  });

  it("scopes the honest copy to the harness when a single harness facet narrows it", () => {
    expect(
      emptyStateMessage(
        AgentComponentKind.Plugin,
        DateRange.AllTime,
        true,
        true,
        "Claude"
      )
    ).toBe("No plugins installed for Claude.");
  });

  it("falls back to the generic filter copy when an owner/source/search filter is active (not an install state)", () => {
    expect(
      emptyStateMessage(
        AgentComponentKind.Plugin,
        DateRange.AllTime,
        true,
        false,
        undefined
      )
    ).toBe("No components match the current filters.");
  });

  it("leaves the observed-kind empty copy unchanged (not a plugin install state)", () => {
    expect(
      emptyStateMessage(
        AgentComponentKind.Skill,
        DateRange.AllTime,
        false,
        false,
        undefined
      )
    ).toBe("No skills yet.");
  });

  it("words a WINDOWED empty Plugins tab as usage, never 'installed' (FEA-4086)", () => {
    expect(
      emptyStateMessage(
        AgentComponentKind.Plugin,
        DateRange.Last30Days,
        false,
        false,
        undefined
      )
    ).toBe("No plugins used in the last 30 days.");
    expect(
      emptyStateMessage(
        AgentComponentKind.Plugin,
        DateRange.Last60Days,
        false,
        false,
        undefined
      )
    ).toBe("No plugins used in the last 60 days.");
    expect(
      emptyStateMessage(
        AgentComponentKind.Plugin,
        DateRange.Last90Days,
        false,
        false,
        undefined
      )
    ).toBe("No plugins used in the last 90 days.");
  });
});
