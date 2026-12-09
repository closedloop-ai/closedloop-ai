import { beforeEach, describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import { registerDeleteArtifactLink } from "../tools/delete-artifact-link.js";
import { expectIssue, UUID_REJECTION } from "./fixtures/zod-issues.js";

const LINK_ID = "019fab70-1b64-700a-9f59-e5ed36b238c4";

const registerTool = vi.fn();
const apiClient = {
  delete: vi.fn(),
};

function registeredHandler() {
  return registerTool.mock.calls[0]?.[2] as
    | ((input: Record<string, unknown>) => Promise<{
        content: { type: string; text: string }[];
        isError?: boolean;
      }>)
    | undefined;
}

function registeredConfig() {
  const call = registerTool.mock.calls[0];
  if (!call) {
    throw new Error("No tool was registered");
  }
  return call[1] as {
    description: string;
    inputSchema: { linkId: z.ZodTypeAny };
  };
}

function registeredLinkIdSchema() {
  return registeredConfig().inputSchema.linkId;
}

describe("delete-artifact-link MCP tool", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    registerDeleteArtifactLink({ registerTool } as never, apiClient as never);
  });

  it("registers the exact tool name and warns that lineage changes", () => {
    expect(registerTool).toHaveBeenCalledWith(
      "delete-artifact-link",
      expect.objectContaining({
        description: expect.stringContaining("PRODUCES"),
        inputSchema: expect.objectContaining({
          linkId: expect.anything(),
        }),
      }),
      expect.any(Function)
    );
  });

  it("states the lineage consequence and the idempotence guarantee", () => {
    const { description } = registeredConfig();

    expect(description).toContain("changes lineage");
    expect(description).toContain("re-shaping the project tree");
    expect(description).toContain("succeeds quietly");
  });

  it("deletes the link by id at the artifact-link item route", async () => {
    apiClient.delete.mockResolvedValue({ deleted: true });

    const response = await registeredHandler()?.({ linkId: LINK_ID });

    expect(apiClient.delete).toHaveBeenCalledWith(`/artifact-links/${LINK_ID}`);
    expect(response).toMatchObject({
      content: [
        { type: "text", text: JSON.stringify({ deleted: true }, null, 2) },
      ],
    });
    expect(response?.isError).toBeUndefined();
  });

  it("rejects an id that is not a UUID before it can reach the API", () => {
    const schema = registeredLinkIdSchema();

    expectIssue(schema.safeParse("PRD-42"), [], UUID_REJECTION);
    expectIssue(schema.safeParse("../documents/PRD-42"), [], UUID_REJECTION);
    expect(schema.safeParse(LINK_ID).success).toBe(true);
  });

  it("surfaces an API failure as an error result instead of a false success", async () => {
    apiClient.delete.mockRejectedValue(new Error("boom"));

    const response = await registeredHandler()?.({ linkId: LINK_ID });

    expect(response?.isError).toBe(true);
    expect(response?.content[0]?.text).toContain("boom");
  });
});
