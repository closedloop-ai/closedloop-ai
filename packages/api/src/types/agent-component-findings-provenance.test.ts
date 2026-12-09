import { describe, expect, it } from "vitest";
import {
  AGENT_COMPONENT_FINDINGS_PROVENANCE_VALUES,
  AgentComponentFindingsProvenance,
  agentComponentFindingsProvenanceLabel,
  isAgentComponentFindingsIngestRoute,
  isAgentComponentFindingsProducerStated,
  isAgentComponentFindingsProvenance,
} from "./agent-component-findings-provenance.ts";

const EXPECTED_PROVENANCE_VALUES = [
  "plugin-emitted",
  "transcript-recovered",
  "unresolved",
];

describe("AgentComponentFindingsProvenance", () => {
  it("carries exactly the three routes, pinned by literal and not by itself", () => {
    expect([...AGENT_COMPONENT_FINDINGS_PROVENANCE_VALUES].sort()).toEqual(
      [...EXPECTED_PROVENANCE_VALUES].sort()
    );
  });

  it("binds each route to its own words, not merely to a distinct string", () => {
    expect(
      agentComponentFindingsProvenanceLabel(
        AgentComponentFindingsProvenance.PluginEmitted
      )
    ).toBe("Plugin-emitted");
    expect(
      agentComponentFindingsProvenanceLabel(
        AgentComponentFindingsProvenance.TranscriptRecovered
      )
    ).toBe("Transcript-recovered");
    expect(
      agentComponentFindingsProvenanceLabel(
        AgentComponentFindingsProvenance.Unresolved
      )
    ).toBe("Source unknown");
  });

  it("labels the three routes distinguishably, so no two share a cell", () => {
    const labels = AGENT_COMPONENT_FINDINGS_PROVENANCE_VALUES.map((value) =>
      agentComponentFindingsProvenanceLabel(value)
    );
    for (const label of labels) {
      expect(label).not.toBe("");
    }
    expect(new Set(labels).size).toBe(
      AGENT_COMPONENT_FINDINGS_PROVENANCE_VALUES.length
    );
  });

  it("treats only the plugin envelope as the producer's own count", () => {
    expect(
      isAgentComponentFindingsProducerStated(
        AgentComponentFindingsProvenance.PluginEmitted
      )
    ).toBe(true);
    expect(
      isAgentComponentFindingsProducerStated(
        AgentComponentFindingsProvenance.TranscriptRecovered
      )
    ).toBe(false);
    expect(
      isAgentComponentFindingsProducerStated(
        AgentComponentFindingsProvenance.Unresolved
      )
    ).toBe(false);
  });

  it("lets an ingest declare a real route but not the read-side fallback", () => {
    expect(
      isAgentComponentFindingsIngestRoute(
        AgentComponentFindingsProvenance.PluginEmitted
      )
    ).toBe(true);
    expect(
      isAgentComponentFindingsIngestRoute(
        AgentComponentFindingsProvenance.TranscriptRecovered
      )
    ).toBe(true);
    expect(
      isAgentComponentFindingsIngestRoute(
        AgentComponentFindingsProvenance.Unresolved
      )
    ).toBe(false);
    expect(
      isAgentComponentFindingsProvenance(
        AgentComponentFindingsProvenance.Unresolved
      )
    ).toBe(true);
  });

  it("refuses a value it has no description for", () => {
    const notProvenances = [
      "",
      "measured",
      "estimated",
      "plugin",
      "PLUGIN-EMITTED",
      "toString",
      undefined,
      null,
      0,
    ];
    for (const value of notProvenances) {
      expect(isAgentComponentFindingsProvenance(value)).toBe(false);
    }
    for (const value of EXPECTED_PROVENANCE_VALUES) {
      expect(isAgentComponentFindingsProvenance(value)).toBe(true);
    }
    for (const value of notProvenances) {
      expect(isAgentComponentFindingsIngestRoute(value)).toBe(false);
    }
  });
});
