import {
  ArtifactKind,
  ArtifactStatus,
  type GenericArtifact,
} from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";

import {
  AgentComponentType,
  agentArtifacts,
  NAME_PARTS_PATTERN,
  OBSERVED_COMPONENT_TYPES,
  recordFor,
} from "@repo/app/shell/v2/components/web-master-preview/components/agent-artifact-model";
import { describe, expect, it } from "vitest";

function byTitle(title: string): GenericArtifact {
  const found = agentArtifacts.find((artifact) => artifact.title === title);
  if (!found) {
    throw new Error(`missing fixture ${title}`);
  }
  return found;
}

function unknownArtifact(
  creationValues?: GenericArtifact["creationValues"]
): GenericArtifact {
  return { ...byTitle("github"), id: "not-in-fixtures", creationValues };
}

describe("OBSERVED_COMPONENT_TYPES", () => {
  it("holds exactly MCP, Tool and Orchestration", () => {
    expect([...OBSERVED_COMPONENT_TYPES].sort()).toEqual(
      [
        AgentComponentType.Mcp,
        AgentComponentType.Tool,
        AgentComponentType.Orchestration,
      ].sort()
    );
  });
});

describe("NAME_PARTS_PATTERN", () => {
  it("splits on runs of whitespace", () => {
    expect("a  b\tc".split(NAME_PARTS_PATTERN)).toEqual(["a", "b", "c"]);
  });
});

describe("agentArtifacts fixtures", () => {
  it("builds eleven Agent-kind artifacts", () => {
    expect(agentArtifacts).toHaveLength(11);
    for (const artifact of agentArtifacts) {
      expect(artifact.kind).toBe(ArtifactKind.Agent);
    }
  });

  it("derives owner initials from the first collaborator", () => {
    const artifact = byTitle("design-critic");
    expect(artifact.owner).toBe("Marisol Ashgrove");
    expect(artifact.ownerInitials).toBe("MA");
  });

  it("maps design-critic to its special project and recency", () => {
    const artifact = byTitle("design-critic");
    expect(artifact.project).toBe("Design system");
    expect(artifact.updated).toBe("just now");
    expect(artifact.updatedAgoMinutes).toBe(2);
  });

  it("maps other titles to the default project and recency", () => {
    const artifact = byTitle("github");
    expect(artifact.project).toBe("Agent platform");
    expect(artifact.updated).toBe("2d ago");
    expect(artifact.updatedAgoMinutes).toBe(2 * 24 * 60);
  });

  it("shows an em dash version for observed component types", () => {
    expect(byTitle("github").currentVersion).toBe("—");
    expect(byTitle("taskcreate").currentVersion).toBe("—");
    expect(byTitle("_add_comment_to_issue").currentVersion).toBe("—");
  });

  it("shows the version count for authored component types", () => {
    expect(byTitle("design-critic").currentVersion).toBe("7");
    expect(byTitle("CLAUDE.md").currentVersion).toBe("22");
  });

  it("maps Resolved to Active with score 91", () => {
    const artifact = byTitle("design-critic");
    expect(artifact.status).toBe(ArtifactStatus.Active);
    expect(artifact.outcomeScore).toBe(91);
  });

  it("maps Unresolved to InReview with score 74", () => {
    const artifact = byTitle("_add_comment_to_issue");
    expect(artifact.status).toBe(ArtifactStatus.InReview);
    expect(artifact.outcomeScore).toBe(74);
  });

  it("derives counts and spend from the input record", () => {
    const artifact = byTitle("_add_comment_to_issue");
    expect(artifact.activityCount).toBe(22);
    expect(artifact.aiSpend).toBe(67.7);
    expect(artifact.commentCount).toBe(9);
    expect(artifact.createdAgoDays).toBe(28);
    expect(artifact.relationshipCount).toBe(687);
    expect(artifact.timeToReadyMinutes).toBe(33);
    expect(artifact.tags).toEqual([AgentComponentType.Tool, "Codex"]);
    expect(artifact.repository).toBe("closedloop-ai");
  });

  it("floors activityCount at 4 for low invocation counts", () => {
    expect(byTitle("prototype-review").activityCount).toBe(4);
  });
});

describe("recordFor", () => {
  it("returns the fixture record for a known artifact", () => {
    const record = recordFor(byTitle("github"));
    expect(record.componentType).toBe(AgentComponentType.Mcp);
    expect(record.invocations).toBe(4521);
    expect(record.artifact.title).toBe("github");
  });

  it("falls back to template defaults without creationValues", () => {
    const artifact = unknownArtifact();
    const record = recordFor(artifact);
    expect(record.artifact).toBe(artifact);
    expect(record.componentType).toBe(AgentComponentType.Agent);
    expect(record.allowedTools).toEqual([]);
    expect(record.definition).toBe("");
    expect(record.harness).toBe("Codex");
    expect(record.invocations).toBe(0);
    expect(record.source).toBe("Not connected");
    expect(record.usageSessions).toBe(0);
    expect(record.versionCount).toBe(1);
    expect(record.model).toBe("opus");
    expect(record.resolution).toBe("Resolved");
  });

  it("accepts a valid component-type creation value", () => {
    const record = recordFor(
      unknownArtifact({ "component-type": AgentComponentType.Hook })
    );
    expect(record.componentType).toBe(AgentComponentType.Hook);
  });

  it("falls back to Agent for an unknown component-type", () => {
    const record = recordFor(unknownArtifact({ "component-type": "Bogus" }));
    expect(record.componentType).toBe(AgentComponentType.Agent);
  });

  it("uses string definition, harness and source values", () => {
    const record = recordFor(
      unknownArtifact({ definition: "d", harness: "Claude", source: "s.md" })
    );
    expect(record.definition).toBe("d");
    expect(record.harness).toBe("Claude");
    expect(record.source).toBe("s.md");
  });

  it("ignores non-string definition, harness and source values", () => {
    const record = recordFor(
      unknownArtifact({ definition: 5, harness: ["x"], source: null })
    );
    expect(record.definition).toBe("");
    expect(record.harness).toBe("Codex");
    expect(record.source).toBe("Not connected");
  });
});
