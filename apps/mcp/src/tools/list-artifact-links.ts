import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  LinkDirection,
  LinkQueryMode,
  LinkType,
} from "@repo/api/src/types/artifact.js";
import type { SessionLinkAttributionEvidence } from "@repo/api/src/types/attribution-evidence.js";
import { sessionLinkAttributionEvidenceSchema } from "@repo/api/src/types/attribution-evidence-schema.js";
import { z } from "zod";
import type { ApiClient } from "../api-client.js";
import {
  ARTIFACT_LINK_DIRECTION_HELP,
  ARTIFACT_LINK_SLUG_HELP,
  ARTIFACT_LINK_TYPE_HELP,
  asRecord,
  buildPaginatedPayload,
  MAX_PAGE_LIMIT,
  readString,
  withErrorHandling,
} from "./tool-utils.js";

export function registerListArtifactLinks(
  server: McpServer,
  apiClient: ApiClient
): void {
  server.registerTool(
    "list-artifact-links",
    {
      description: `List typed, directional relationships for an artifact (e.g. PRD-to-plan, feature-to-plan). Pass the artifact id (UUID) or supported slug (PRD-*, PLN-*, FEA-*) verbatim for artifactId. ${ARTIFACT_LINK_DIRECTION_HELP} ${ARTIFACT_LINK_TYPE_HELP}`,
      inputSchema: {
        artifactId: z
          .string()
          .describe(`Artifact ID. ${ARTIFACT_LINK_SLUG_HELP}`),
        linkType: z
          .enum(LinkType)
          .optional()
          .describe(`Filter by link type. ${ARTIFACT_LINK_TYPE_HELP}`),
        direction: z
          .enum(LinkDirection)
          .optional()
          .describe(
            "Which links to return relative to artifactId (the param value names the OTHER endpoint's role). 'target' = outgoing links where artifactId is the source: its downstream/produced children (e.g. the plans a feature produces). 'source' = incoming links where artifactId is the target: its upstream producers (e.g. the feature that produced this plan). 'both' = all (default)."
          ),
        mode: z
          .enum(LinkQueryMode)
          .optional()
          .describe(
            "'direct' returns only immediate links; 'tree' traverses the link graph via BFS"
          ),
        maxDepth: z
          .number()
          .int()
          .min(1)
          .max(MAX_TREE_DEPTH)
          .optional()
          .describe(
            `Max traversal depth when mode='tree' (1-${MAX_TREE_DEPTH}). direction='both' (the default) follows every link in both directions, so its tree is limited to ${MAX_BOTH_DIRECTION_TREE_DEPTH} and uses ${MAX_BOTH_DIRECTION_TREE_DEPTH} when maxDepth is omitted; pass direction 'source' or 'target' to walk a lineage deeper.`
          ),
        limit: z
          .number()
          .int()
          .min(1)
          .max(MAX_PAGE_LIMIT)
          .optional()
          .describe(
            `Maximum number of artifact links to return (1-${MAX_PAGE_LIMIT})`
          ),
        offset: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Starting offset for pagination (default 0)"),
      },
    },
    ({ artifactId, linkType, direction, mode, maxDepth, limit, offset }) =>
      withErrorHandling(async () => {
        const query: Record<string, string> = { artifactId };
        if (linkType !== undefined) {
          query.linkType = linkType;
        }
        if (direction !== undefined) {
          query.direction = direction;
        }
        if (mode !== undefined) {
          query.mode = mode;
        }
        const depth =
          mode === LinkQueryMode.Tree
            ? boundTreeDepth(direction, maxDepth)
            : maxDepth;
        if (depth !== undefined) {
          query.maxDepth = String(depth);
        }

        const links = await fetchAllResolvedLinkPages(apiClient, query);
        const payload = buildPaginatedPayload(links, {
          limit,
          offset,
          mapItem: (value) => shapeResolvedLink(value),
        });
        const text = JSON.stringify(payload, null, 2);
        return {
          content: [{ type: "text" as const, text }],
        };
      })
  );
}

function shapeResolvedLink(value: unknown): {
  id: string | null;
  linkType: string | null;
  createdAt: string | null;
  source: ArtifactEndpointShape;
  target: ArtifactEndpointShape;
  sessionEvidence?: SessionLinkAttributionEvidence;
} {
  const row = asRecord(value);
  const sessionEvidence = sessionLinkAttributionEvidenceSchema.safeParse(
    row.sessionEvidence
  );
  return {
    id: readString(row.id),
    linkType: readString(row.linkType),
    createdAt: readString(row.createdAt),
    source: shapeEndpoint(row.source),
    target: shapeEndpoint(row.target),
    ...(sessionEvidence.success
      ? { sessionEvidence: sessionEvidence.data }
      : {}),
  };
}

type ArtifactEndpointShape = {
  id: string | null;
  type: string | null;
  subtype: string | null;
  name: string | null;
  slug: string | null;
  externalUrl: string | null;
};

function shapeEndpoint(value: unknown): ArtifactEndpointShape {
  const row = asRecord(value);
  return {
    id: readString(row.id),
    type: readString(row.type),
    subtype: readString(row.subtype),
    name: readString(row.name),
    slug: readString(row.slug),
    externalUrl: readString(row.externalUrl),
  };
}

async function fetchAllResolvedLinkPages(
  apiClient: ApiClient,
  query: Record<string, string>
): Promise<unknown[]> {
  const all: unknown[] = [];
  let cursor: string | undefined;
  let snapshotId: string | undefined;

  for (;;) {
    const response = await apiClient.get<unknown>("/artifact-links/resolved", {
      ...query,
      paginated: "true",
      ...(cursor === undefined ? {} : { cursor }),
      ...(snapshotId === undefined ? {} : { snapshotId }),
    });
    const page = readResolvedLinkPage(response);
    all.push(...page.items);

    if (page.nextCursor === undefined || page.nextCursor === cursor) {
      return all;
    }
    cursor = page.nextCursor;
    snapshotId = page.snapshotId;
  }
}

function readResolvedLinkPage(response: unknown): {
  items: unknown[];
  nextCursor?: string;
  snapshotId?: string;
} {
  if (Array.isArray(response)) {
    return { items: response };
  }
  const row = asRecord(response);
  if (!Array.isArray(row.items)) {
    throw new Error(
      "GET /artifact-links/resolved: expected an ArtifactLinkPage with an items array or a bare array"
    );
  }
  const items = row.items;
  const nextCursor = readString(row.nextCursor);
  const snapshotId = readString(row.snapshotId);
  return nextCursor === null
    ? { items }
    : { items, nextCursor, ...(snapshotId ? { snapshotId } : {}) };
}

const MAX_TREE_DEPTH = 10;
const MAX_BOTH_DIRECTION_TREE_DEPTH = 2;

function boundTreeDepth(
  direction: LinkDirection | undefined,
  maxDepth: number | undefined
): number | undefined {
  if ((direction ?? LinkDirection.Both) !== LinkDirection.Both) {
    return maxDepth;
  }
  if (maxDepth === undefined) {
    return MAX_BOTH_DIRECTION_TREE_DEPTH;
  }
  if (maxDepth > MAX_BOTH_DIRECTION_TREE_DEPTH) {
    throw new Error(
      `mode='tree' with direction='both' accepts maxDepth up to ${MAX_BOTH_DIRECTION_TREE_DEPTH} (received ${maxDepth}). Pass direction 'source' or 'target' to walk deeper (maxDepth up to ${MAX_TREE_DEPTH}).`
    );
  }
  return maxDepth;
}
