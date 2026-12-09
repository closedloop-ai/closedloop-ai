import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  type GitHubSourceAccessDecision,
  githubSourceAccessDecisionSchema,
  githubSourceAccessRequestSchema,
} from "@repo/api/src/types/github-source-access.js";
import type { ApiClient } from "../api-client.js";
import { withErrorHandling } from "./tool-utils.js";

export function registerGetGitHubSourceAccess(
  server: McpServer,
  apiClient: ApiClient
): void {
  server.registerTool(
    "get-github-source-access",
    {
      description:
        "Check up to 500 known artifact IDs for explicit GitHub source-access restrictions in this organization. Missing IDs and ordinary native documents are not reported as restricted. Disabling sync retains access. This tool returns IDs only and does not change any records.",
      inputSchema: githubSourceAccessRequestSchema.shape,
      annotations: { readOnlyHint: true },
    },
    (input) =>
      withErrorHandling(async () => {
        const result = await apiClient.post<GitHubSourceAccessDecision>(
          "/integrations/github/issue-sync/source-access",
          input
        );
        const decision = githubSourceAccessDecisionSchema.parse(result);
        const candidates = new Set(input.artifactIds);
        if (decision.restrictedArtifactIds.some((id) => !candidates.has(id))) {
          throw new Error(
            "Source access response contains an unrequested artifact"
          );
        }
        return {
          content: [{ type: "text" as const, text: JSON.stringify(decision) }],
        };
      })
  );
}
