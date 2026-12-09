import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  TAG_LIST_DEFAULT_LIMIT,
  TAG_LIST_MAX_LIMIT,
  TAG_LIST_MAX_OFFSET,
} from "@repo/api/src/types/tag.js";
import { z } from "zod";
import type { ApiClient } from "../api-client.js";
import {
  fetchOrgTagPage,
  TAG_APPLY_SIDE_EFFECT_HELP,
  TAGS_WRITABLE_HELP,
  type TagWireRow,
} from "./tag-resolution.js";
import { buildPaginatedPayload, withErrorHandling } from "./tool-utils.js";

export function registerListTags(
  server: McpServer,
  apiClient: ApiClient
): void {
  server.registerTool(
    "list-tags",
    {
      description: `List one page of the organization's tags, ordered by name. This returns a PAGE, not the whole catalogue: it defaults to ${TAG_LIST_DEFAULT_LIMIT} tags and returns at most ${TAG_LIST_MAX_LIMIT}, so call again with nextOffset until hasMore is false before concluding a tag does not exist. Pass search to narrow by substring instead of paging through everything. ${TAGS_WRITABLE_HELP} Tag names are unique case-insensitively, so a name returned here is the one to pass to tag-artifact. ${TAG_APPLY_SIDE_EFFECT_HELP}`,
      inputSchema: {
        limit: z
          .number()
          .int()
          .min(1)
          .max(TAG_LIST_MAX_LIMIT)
          .optional()
          .describe(
            `Maximum number of tags to return (1-${TAG_LIST_MAX_LIMIT})`
          ),
        offset: z
          .number()
          .int()
          .min(0)
          .max(TAG_LIST_MAX_OFFSET)
          .optional()
          .describe(
            `Starting offset for pagination (0-${TAG_LIST_MAX_OFFSET}, default 0)`
          ),
        search: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe(
            "Case-insensitive substring filter on the tag name. Use this to check whether a tag exists instead of paging the whole catalogue."
          ),
      },
    },
    ({ limit, offset, search }) =>
      withErrorHandling(async () => {
        const resolvedLimit = limit ?? TAG_LIST_DEFAULT_LIMIT;
        const resolvedOffset = offset ?? 0;
        const page = await fetchOrgTagPage(apiClient, {
          limit: resolvedLimit,
          offset: resolvedOffset,
          search,
        });
        const payload = buildPaginatedPayload<TagWireRow>(
          page.serverPaged ? page.tags : applyLocalSearch(page.tags, search),
          {
            limit: resolvedLimit,
            offset: resolvedOffset,
            mapItem: (tag) => tag,
            page: page.serverPaged
              ? { total: page.total, hasMore: page.hasMore }
              : undefined,
          }
        );
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(payload, null, 2),
            },
          ],
        };
      })
  );
}

function applyLocalSearch(
  tags: TagWireRow[],
  search: string | undefined
): TagWireRow[] {
  if (search === undefined) {
    return tags;
  }
  const needle = search.toLowerCase();
  return tags.filter((tag) => tag.name.toLowerCase().includes(needle));
}
