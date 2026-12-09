import {
  STORYBOOK_STORY_REFERENCE_REQUIRED_MESSAGE,
  STORYBOOK_STORY_TARGET_REQUIRED_MESSAGE,
  StorybookStoryLocationKind,
} from "@repo/api/src/types/storybook-story-link.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiClient } from "../api-client.js";
import {
  registerCreateStorybookStoryLink,
  registerListStorybookStoryLinks,
} from "../tools/storybook-story-links.js";
import {
  createToolHarnessWithMock,
  firstIssue,
  parseToolPayload,
  registeredToolConfig,
  registeredToolName,
} from "./fixtures/tool-harness.js";

const STORY_ID = "design-system-button--primary";
const PATH = "/artifact-links/storybook-stories";
const apiClient = { get: vi.fn(), post: vi.fn() };

const create = createToolHarnessWithMock(
  registerCreateStorybookStoryLink,
  apiClient as unknown as ApiClient
);
const createName = registeredToolName(create.registerTool);
const createSchema = registeredToolConfig(create.registerTool).inputSchema;
const list = createToolHarnessWithMock(
  registerListStorybookStoryLinks,
  apiClient as unknown as ApiClient
);

function wireLink(overrides: Record<string, unknown> = {}) {
  return {
    linkId: "019fab70-1b64-700a-9f59-e5ed36b238c4",
    linkCreatedAt: "2026-11-26T00:00:00.000Z",
    documentId: "019fab70-1b64-700a-9f59-000000000001",
    storyArtifactId: "019fab70-1b64-700a-9f59-000000000002",
    story: { storyId: STORY_ID, branchName: "vibe/x", deploymentUrl: null },
    location: { kind: "link_out", url: "https://example.test/storybook" },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("create-storybook-story-link", () => {
  it("registers under its name and validates the story id at the boundary", () => {
    expect(createName).toBe("create-storybook-story-link");
    const schema = createSchema;
    expect(firstIssue(schema.storyId, "Not A Story")?.code).toBe(
      "invalid_format"
    );
    expect(schema.storyId.safeParse(STORY_ID).success).toBe(true);
  });

  it("posts only the references the caller supplied", async () => {
    apiClient.post.mockResolvedValue({ ...wireLink(), created: true });
    await create.handler({
      documentId: "PRD-7",
      storyId: STORY_ID,
      branchName: "vibe/x",
    });
    expect(apiClient.post).toHaveBeenCalledWith(PATH, {
      documentId: "PRD-7",
      storyId: STORY_ID,
      branchName: "vibe/x",
    });
  });

  it("refuses a call with neither a branch nor a build before calling the API", async () => {
    const result = await create.handler({
      documentId: "PRD-7",
      storyId: STORY_ID,
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain(
      STORYBOOK_STORY_REFERENCE_REQUIRED_MESSAGE
    );
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  it("links a component by its component id", async () => {
    expect(
      createSchema.componentId.safeParse("design-system-button").success
    ).toBe(true);
    expect(createSchema.componentId.safeParse(STORY_ID).success).toBe(false);
    apiClient.post.mockResolvedValue({ ...wireLink(), created: true });
    await create.handler({
      documentId: "PRD-7",
      componentId: "design-system-button",
      branchName: "green",
    });
    expect(apiClient.post).toHaveBeenCalledWith(PATH, {
      documentId: "PRD-7",
      componentId: "design-system-button",
      branchName: "green",
    });
  });

  it("refuses a call naming both or neither of a story and a component", async () => {
    for (const target of [
      {},
      { storyId: STORY_ID, componentId: "design-system-button" },
    ]) {
      const result = await create.handler({
        documentId: "PRD-7",
        branchName: "green",
        ...target,
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain(
        STORYBOOK_STORY_TARGET_REQUIRED_MESSAGE
      );
    }
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  it("returns the created link with its created flag", async () => {
    apiClient.post.mockResolvedValue({ ...wireLink(), created: false });
    const payload = parseToolPayload(
      await create.handler({
        documentId: "PRD-7",
        storyId: STORY_ID,
        branchName: "vibe/x",
      })
    );
    expect(payload).toEqual({ ...wireLink(), created: false });
  });

  it("errors on a 2xx that carries no link instead of reporting success", async () => {
    apiClient.post.mockResolvedValue(null);
    const result = await create.handler({
      documentId: "PRD-7",
      storyId: STORY_ID,
      branchName: "vibe/x",
    });
    expect(result.isError).toBe(true);
  });
});

describe("list-storybook-story-links", () => {
  it("reads the document's links", async () => {
    apiClient.get.mockResolvedValue({ links: [wireLink()] });
    const payload = parseToolPayload(
      await list.handler({ documentId: "ISS-1" })
    );
    expect(apiClient.get).toHaveBeenCalledWith(PATH, { documentId: "ISS-1" });
    expect(payload).toEqual({ links: [wireLink()] });
  });

  it("reads a link from an API build that predates location as having none", async () => {
    const { location: _omitted, ...older } = wireLink();
    apiClient.get.mockResolvedValue({ links: [older] });
    const payload = parseToolPayload(
      await list.handler({ documentId: "ISS-1" })
    ) as { links: { location: unknown }[] };
    expect(payload.links[0]?.location).toBeNull();
  });

  it("passes a location kind it does not know through instead of failing", async () => {
    const future = wireLink({
      location: { kind: "future_kind", url: "https://x.test" },
    });
    apiClient.get.mockResolvedValue({ links: [future] });
    const payload = parseToolPayload(
      await list.handler({ documentId: "ISS-1" })
    ) as { links: { location: { kind: string } }[] };
    expect(payload.links[0]?.location.kind).toBe("future_kind");
    expect(payload.links[0]?.location.kind).not.toBe(
      StorybookStoryLocationKind.Embed
    );
  });
});
