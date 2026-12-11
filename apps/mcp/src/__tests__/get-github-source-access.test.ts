import { describe, expect, it, vi } from "vitest";
import { registerGetGitHubSourceAccess } from "../tools/get-github-source-access.js";
import {
  createToolHarnessWithMock,
  parseToolPayload,
  registeredInputSchema,
  registeredToolConfig,
} from "./fixtures/tool-harness.js";

const artifactId = "00000000-0000-4000-8000-000000000001";
const otherId = "00000000-0000-4000-8000-000000000002";
function harness(post: ReturnType<typeof vi.fn>) {
  return createToolHarnessWithMock(registerGetGitHubSourceAccess, {
    post,
  } as never);
}
describe("get-github-source-access", () => {
  it("returns the typed ID-only decision through the existing API client", async () => {
    const post = vi.fn().mockResolvedValue({
      restrictedArtifactIds: [artifactId],
      futureOptionalField: true,
    });
    const tool = harness(post);
    expect(
      parseToolPayload(await tool.handler({ artifactIds: [artifactId] }))
    ).toEqual({ restrictedArtifactIds: [artifactId] });
    expect(post).toHaveBeenCalledWith(
      "/integrations/github/issue-sync/source-access",
      { artifactIds: [artifactId] }
    );
    expect(registeredToolConfig(tool.registerTool)).toMatchObject({
      annotations: { readOnlyHint: true },
    });
  });
  it("does not turn a malformed response into an empty denial list", async () => {
    const tool = harness(
      vi.fn().mockResolvedValue({ restrictedArtifactIds: ["not-an-id"] })
    );
    expect((await tool.handler({ artifactIds: [artifactId] })).isError).toBe(
      true
    );
  });
  it("refuses source denials outside the requested candidate set", async () => {
    const tool = harness(
      vi.fn().mockResolvedValue({ restrictedArtifactIds: [otherId] })
    );
    expect((await tool.handler({ artifactIds: [artifactId] })).isError).toBe(
      true
    );
  });
  it("preserves API failures instead of reporting that every record is accessible", async () => {
    const tool = harness(
      vi.fn().mockRejectedValue(new Error("API unavailable"))
    );
    expect((await tool.handler({ artifactIds: [artifactId] })).isError).toBe(
      true
    );
  });
  it("registers the shared UUID and batch-size boundary with the MCP server", () => {
    const tool = harness(vi.fn());
    const schema = registeredInputSchema(tool.registerTool);
    expect(schema.safeParse({ artifactIds: [artifactId] }).success).toBe(true);
    expect(schema.safeParse({ artifactIds: ["invalid"] }).success).toBe(false);
    expect(
      schema.safeParse({
        artifactIds: Array.from({ length: 501 }, () => artifactId),
      }).success
    ).toBe(false);
  });
});
