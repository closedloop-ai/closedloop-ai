import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { ApiClient } from "../api-client.js";
import {
  buildPaginatedPayload,
  MAX_PAGE_LIMIT,
  readNumber,
  readString,
  withErrorHandling,
} from "./tool-utils.js";

type TeamWireRow = {
  id?: unknown;
  name?: unknown;
  slug?: unknown;
  memberCount?: unknown;
  projectCount?: unknown;
  updatedAt?: unknown;
};

export function registerListTeams(
  server: McpServer,
  apiClient: ApiClient
): void {
  server.registerTool(
    "list-teams",
    {
      description:
        "List the teams in the authenticated user's organization. A project must belong to a team, so use this to find the teamId that create-project requires and update-project accepts. Teams are identified by UUID only (no slug form).",
      inputSchema: {
        limit: z
          .number()
          .int()
          .min(1)
          .max(MAX_PAGE_LIMIT)
          .optional()
          .describe(`Maximum number of teams to return (1-${MAX_PAGE_LIMIT})`),
        offset: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Starting offset for pagination (default 0)"),
      },
    },
    ({ limit, offset }) =>
      withErrorHandling(async () => {
        const teams = await apiClient.get<TeamWireRow[]>("/teams");
        const payload = buildPaginatedPayload<TeamWireRow>(teams, {
          limit,
          offset,
          mapItem: (row) => ({
            id: readString(row.id),
            name: readString(row.name),
            slug: readString(row.slug),
            memberCount: readNumber(row.memberCount),
            projectCount: readNumber(row.projectCount),
            updatedAt: readString(row.updatedAt),
          }),
        });
        return {
          content: [
            { type: "text" as const, text: JSON.stringify(payload, null, 2) },
          ],
        };
      })
  );
}
