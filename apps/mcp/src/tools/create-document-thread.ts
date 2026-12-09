import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { documentThreadMentionsSchema } from "@repo/api/src/types/comment.js";
import { z } from "zod";
import type { ApiClient } from "../api-client.js";
import {
  encodePathSegment,
  requiredIdOrSlug,
  withErrorHandling,
} from "./tool-utils.js";

export function registerCreateDocumentThread(
  server: McpServer,
  apiClient: ApiClient
): void {
  server.registerTool(
    "create-document-thread",
    {
      description:
        "Create a Liveblocks-backed comment thread on a document by UUID or slug (PRD-*, PLN-*, FEA-*). Pass the user's slug verbatim.\n\nWith anchorText, the thread is anchored to that exact text in the document. Without anchorText, an unanchored Liveblocks artifact-level document comment is created for comments that don't reference specific document text.",
      inputSchema: {
        documentId: requiredIdOrSlug(
          "Document",
          ["PRD-7", "PLN-12", "FEA-42"],
          "Use list-documents to find one."
        ),
        body: z.string().min(1).describe("Comment body text"),
        anchorText: z
          .string()
          .min(1)
          .optional()
          .describe(
            "Exact text in the document to anchor this comment to. Case-sensitive. Must be unique within the document. May span inline formatting (bold/italic) within a single textblock (paragraph, heading, list item, etc.), but cannot cross textblock boundaries. Omit to create an unanchored Liveblocks artifact-level document comment."
          ),
        mentions: documentThreadMentionsSchema
          .optional()
          .describe(
            'User UUIDs to @-mention in this comment; use list-users to find them. The body must name each mentioned user right after an @, exactly as list-users returns them: "@First Last" or "@email". An id whose name is not in the body is kept in the comment\'s mention list but renders as plain text. An id that is not an active member of the caller\'s organization is dropped, and an organization still on the Liveblocks comment store ignores every id. Omit for a plain-text comment.'
          ),
      },
    },
    ({ documentId, body, anchorText, mentions }) =>
      withErrorHandling(async () => {
        const result = await apiClient.post<unknown>(
          `/documents/${encodePathSegment(documentId)}/threads`,
          {
            body,
            ...(anchorText === undefined ? {} : { anchorText }),
            ...(mentions === undefined ? {} : { mentions }),
          }
        );
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(result, null, 2),
            },
          ],
        };
      })
  );
}
