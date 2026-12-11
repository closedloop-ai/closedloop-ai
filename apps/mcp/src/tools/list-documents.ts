import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { LinkType } from "@repo/api/src/types/artifact.js";
import {
  DOCUMENT_LIST_MAX_OFFSET,
  type DocumentWithProject,
  documentListPageSchema,
  documentTypeInputSchema,
} from "@repo/api/src/types/document.js";
import { z } from "zod";
import type { ApiClient } from "../api-client.js";
import { McpApiError } from "../api-error.js";
import {
  asRecord,
  buildPaginatedPayload,
  buildQuery,
  DEFAULT_PAGE_LIMIT,
  DOCUMENT_DOC_HELP,
  describeIdOrSlug,
  extractArrayItems,
  MAX_PAGE_LIMIT,
  type McpUrlBuilder,
  PARENT_ARTIFACT_METADATA_HELP,
  type ParentArtifactProjectionInput,
  readCreatorId,
  readNumber,
  readString,
  readTagSummaries,
  withErrorHandling,
  withParentArtifactProjection,
} from "./tool-utils.js";

type JsonDocumentWithProject = Partial<
  Omit<DocumentWithProject, "createdAt" | "updatedAt" | "dueDate">
> & {
  createdAt?: string | null;
  updatedAt?: string | null;
  dueDate?: string | null;
};

type JsonParentProjection = ParentArtifactProjectionInput & {
  targetId: string;
};

export function shapeListDocumentItem(
  value: JsonDocumentWithProject,
  parentProjection?: JsonParentProjection | null
) {
  const row = asRecord(value);
  const assigneeRaw = asRecord(row.assignee);
  const projectRaw = asRecord(row.project);
  const base = {
    id: readString(row.id),
    title: readString(row.title),
    slug: readString(row.slug),
    type: readString(row.type),
    status: readString(row.status),
    projectId: readString(row.projectId),
    dueDate: readString(row.dueDate),
    priority: readString(row.priority),

    sortOrder: readNumber(row.sortOrder),
    assigneeId: readString(row.assigneeId),
    // ISS-14842: omitted when an older API omits it.
    ...("createdById" in row
      ? { createdById: readCreatorId(row.createdById) }
      : {}),
    createdAt: readString(row.createdAt),
    updatedAt: readString(row.updatedAt),
    tags: readTagSummaries(row.tags),
    assignee: row.assignee
      ? {
          id: readString(assigneeRaw.id),
          email: readString(assigneeRaw.email),
          firstName: readString(assigneeRaw.firstName),
          lastName: readString(assigneeRaw.lastName),
          avatarUrl: readString(assigneeRaw.avatarUrl),
        }
      : null,
    project: row.project ? { name: readString(projectRaw.name) } : null,
  };
  return parentProjection === undefined
    ? base
    : withParentArtifactProjection(base, parentProjection);
}

async function fetchParentProjectionMap(
  apiClient: ApiClient,
  ids: string[]
): Promise<Map<string, JsonParentProjection> | null> {
  if (ids.length === 0) {
    return new Map();
  }
  try {
    const projections = await apiClient.get<JsonParentProjection[]>(
      "/artifact-links/parents",
      { targetIds: ids, linkType: LinkType.Produces }
    );
    return new Map(
      projections.map((projection) => [projection.targetId, projection])
    );
  } catch (error) {
    if (error instanceof McpApiError && error.status === 404) {
      return null;
    }
    throw error;
  }
}

/**
 * Register the list-documents tool on the given MCP server.
 * Calls GET /documents with optional filters for projectId, type, assigneeId
 * and createdById, and — ISS-6137 — the page bound this tool returns, so the
 * server slices rather than this tool slicing a corpus it fetched whole.
 */
export function registerListDocuments(
  server: McpServer,
  apiClient: ApiClient,
  urls: McpUrlBuilder
): void {
  server.registerTool(
    "list-documents",
    {
      description: `List documents. ${DOCUMENT_DOC_HELP} Filter by project, type (\`ISSUE\`≡\`FEATURE\`), assignee, or creator. Returned \`slug\` values are the preferred user-facing handles for follow-up calls. ${PARENT_ARTIFACT_METADATA_HELP}`,
      inputSchema: {
        projectId: z
          .string()
          .optional()
          .describe(describeIdOrSlug("Project", "PRO-7")),
        assigneeId: z
          .string()
          .optional()
          .describe("Filter by assignee user ID"),
        createdById: z
          .string()
          .uuid()
          .optional()
          .describe("Filter by the user ID that created the document"),

        type: documentTypeInputSchema
          .optional()
          .describe(
            `${DOCUMENT_DOC_HELP} Filter by type (\`ISSUE\`≡\`FEATURE\`).`
          ),
        limit: z
          .number()
          .int()
          .min(1)
          .max(MAX_PAGE_LIMIT)
          .optional()
          .describe(`Maximum documents to return (1-${MAX_PAGE_LIMIT})`),
        offset: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Starting offset for pagination (default 0)"),
        includeParentArtifact: z
          .boolean()
          .optional()
          .describe(
            "Include the selected direct parentArtifact projection from artifact-link lineage. Default true; set false when parent context is not needed."
          ),
      },
    },
    ({
      projectId,
      assigneeId,
      createdById,
      type,
      limit,
      offset,
      includeParentArtifact,
    }) =>
      withErrorHandling(async () => {
        const resolvedOffset = offset ?? 0;
        const resolvedLimit = limit ?? DEFAULT_PAGE_LIMIT;

        const boundedQuery = buildQuery({
          projectId,
          assigneeId,
          createdById,
          type,
          limit: String(resolvedLimit),
          offset: String(resolvedOffset),
          includeTotal: "true",
        });

        const { pageDocuments, total, hasMore } = await readDocumentPage(
          () => apiClient.get<unknown>("/documents", boundedQuery),
          () =>
            apiClient.get<unknown>(
              "/documents",
              buildQuery({ projectId, assigneeId, createdById, type })
            ),
          { limit: resolvedLimit, offset: resolvedOffset }
        );
        const parentProjectionMap =
          includeParentArtifact === false
            ? null
            : await fetchParentProjectionMap(
                apiClient,
                pageDocuments
                  .map((document) => readString(document.id))
                  .filter((id): id is string => id !== null)
              );

        const payload = buildPaginatedPayload<JsonDocumentWithProject>(
          pageDocuments,
          {
            limit,
            offset,
            page: { total, hasMore },
            mapItem: (item) => {
              const itemId = readString(item.id);
              const shaped = shapeListDocumentItem(
                item,
                parentProjectionMap === null
                  ? undefined
                  : (parentProjectionMap.get(itemId ?? "") ?? {
                      targetId: itemId ?? "",
                      linkId: null,
                      linkType: null,
                      linkCreatedAt: null,
                      parentArtifact: null,
                    })
              );
              return {
                ...shaped,
                webUrl: urls.buildDocumentUrlFromRecord(asRecord(item)),
              };
            },
          }
        );
        return {
          content: [
            { type: "text" as const, text: JSON.stringify(payload, null, 2) },
          ],
        };
      })
  );
}

async function resolveDocumentPage(
  documents: unknown,
  page: DocumentPageRequest,
  readUnbounded: () => Promise<unknown>
): Promise<{
  pageDocuments: JsonDocumentWithProject[];
  total: number;
  hasMore: boolean;
}> {
  const envelope = documentListPageSchema.safeParse(documents);
  if (envelope.success) {
    const items = extractArrayItems<JsonDocumentWithProject>(
      envelope.data.items
    );

    if (envelope.data.limit === null) {
      return slicePage(items, page);
    }
    return {
      pageDocuments: items,
      total: envelope.data.total,
      hasMore: envelope.data.hasMore,
    };
  }
  const bare = extractArrayItems<JsonDocumentWithProject>(documents);
  if (isWholeMatchingSet(bare, page)) {
    return slicePage(bare, page);
  }
  return slicePage(
    extractArrayItems<JsonDocumentWithProject>(await readUnbounded()),
    page
  );
}

type DocumentPageRequest = {
  limit: number;
  offset: number;
};

function isWholeMatchingSet(
  bare: JsonDocumentWithProject[],
  page: DocumentPageRequest
): boolean {
  return page.offset === 0 && bare.length !== page.limit;
}

function slicePage(
  allDocuments: JsonDocumentWithProject[],
  page: DocumentPageRequest
): {
  pageDocuments: JsonDocumentWithProject[];
  total: number;
  hasMore: boolean;
} {
  const pageDocuments = allDocuments.slice(
    page.offset,
    page.offset + page.limit
  );
  return {
    pageDocuments,
    total: allDocuments.length,
    hasMore: page.offset + pageDocuments.length < allDocuments.length,
  };
}

async function readDocumentPage(
  readBounded: () => Promise<unknown>,
  readUnbounded: () => Promise<unknown>,
  page: DocumentPageRequest
): Promise<{
  pageDocuments: JsonDocumentWithProject[];
  total: number;
  hasMore: boolean;
}> {
  let documents: unknown;
  try {
    documents = await readBounded();
  } catch (error) {
    if (!isPreDeepOffsetRejection(error, page)) {
      throw error;
    }
    return slicePage(
      extractArrayItems<JsonDocumentWithProject>(await readUnbounded()),
      page
    );
  }
  return await resolveDocumentPage(documents, page, readUnbounded);
}

function isPreDeepOffsetRejection(
  error: unknown,
  page: DocumentPageRequest
): boolean {
  return (
    error instanceof McpApiError &&
    error.status === 400 &&
    page.offset > DOCUMENT_LIST_MAX_OFFSET
  );
}
