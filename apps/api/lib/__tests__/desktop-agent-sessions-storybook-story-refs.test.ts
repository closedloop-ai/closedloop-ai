import {
  ArtifactRefMethod,
  ArtifactRefRelation,
  ArtifactRefTargetKind,
} from "@repo/api/src/types/session-artifact-link";
import { PRODUCTION_STORYBOOK_BASE_URL } from "@repo/api/src/types/storybook-origins";
import { describe, expect, it } from "vitest";
import { parseDesktopAgentSessionsPayload } from "../desktop-agent-sessions-schema";
import { validDesktopAgentSessionsPayload as validPayload } from "./desktop-agent-sessions-handler-fixtures";

const STORY_ID = "primitives-badge--default";

function storyRef(overrides: Record<string, unknown> = {}) {
  return {
    kind: ArtifactRefTargetKind.StorybookStory,
    storyId: STORY_ID,
    deploymentUrl: PRODUCTION_STORYBOOK_BASE_URL,
    method: ArtifactRefMethod.UrlInMessage,
    relation: ArtifactRefRelation.Input,
    ...overrides,
  };
}

function closedloopRef() {
  return {
    kind: ArtifactRefTargetKind.ClosedloopArtifact,
    slug: "ISS-14805",
    isPrimary: true,
    method: ArtifactRefMethod.McpToolCall,
  };
}

function parseRefs(artifactRefs: unknown[]) {
  return parseDesktopAgentSessionsPayload({
    ...validPayload,
    sessions: [{ ...validPayload.sessions[0], artifactRefs }],
  });
}

describe("parseDesktopAgentSessionsPayload — storybook_story refs (ISS-14805)", () => {
  it("accepts a story ref beside the refs an older Desktop sends", () => {
    const written = storyRef({
      deploymentUrl: undefined,
      branchName: "vibe/badge",
      method: ArtifactRefMethod.StoryFileWrite,
      relation: ArtifactRefRelation.Created,
    });
    const result = parseRefs([closedloopRef(), storyRef(), written]);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.payload.sessions[0].artifactRefs).toEqual([
        closedloopRef(),
        storyRef(),
        {
          kind: ArtifactRefTargetKind.StorybookStory,
          storyId: STORY_ID,
          branchName: "vibe/badge",
          method: ArtifactRefMethod.StoryFileWrite,
          relation: ArtifactRefRelation.Created,
        },
      ]);
    }
  });

  it("accepts a ref naming a component, as a story ref rolls up to (ISS-14805 ruling, 2026-11-30)", () => {
    const componentRef = storyRef({ storyId: "primitives-badge" });
    const result = parseRefs([componentRef]);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.payload.sessions[0].artifactRefs).toEqual([componentRef]);
    }
  });

  it("drops a kind this cloud does not know and keeps the story ref", () => {
    const result = parseRefs([
      { kind: "some_future_kind", storyId: STORY_ID },
      storyRef(),
    ]);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.payload.sessions[0].artifactRefs).toEqual([storyRef()]);
    }
  });

  it.each([
    ["a malformed story id", storyRef({ storyId: "Not A Story" })],
    ["an http build", storyRef({ deploymentUrl: "http://storybook.example" })],
    [
      "a credentialed build",
      storyRef({ deploymentUrl: "https://user:pass@storybook.example" }),
    ],
    ["neither a branch nor a build", storyRef({ deploymentUrl: undefined })],
  ])("drops %s without rejecting the batch", (_name, malformed) => {
    const result = parseRefs([closedloopRef(), malformed]);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.payload.sessions[0].artifactRefs).toEqual([
        closedloopRef(),
      ]);
    }
  });

  it("treats an all-malformed story set as no change, not a clear", () => {
    const result = parseRefs([storyRef({ storyId: "Not A Story" })]);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.payload.sessions[0].artifactRefs).toBeUndefined();
    }
  });
});
