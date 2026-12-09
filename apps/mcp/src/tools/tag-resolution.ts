import { DocumentType } from "@repo/api/src/types/document.js";
import { TAG_LIST_DEFAULT_LIMIT } from "@repo/api/src/types/tag.js";
import { z } from "zod";
import type { ApiClient } from "../api-client.js";
import { McpApiError } from "../api-error.js";
import {
  asRecord,
  buildQuery,
  encodePathSegment,
  extractArrayItems,
  readString,
} from "./tool-utils.js";

export type TagWireRow = { id: string; name: string; color: string | null };

export type ResolvedTag = { tag: TagWireRow; created: boolean };

const CONFLICT_STATUS = 409;

export const MAX_TAG_CREATE_ATTEMPTS = 2;

export const TAGS_WRITABLE_HELP =
  "Tags are READABLE AND WRITABLE through MCP: list-tags reads them, tag-artifact applies one, untag-artifact removes one. Use a tag to group work thematically — do NOT create a project for that.";

export const TAG_APPLY_SIDE_EFFECT_HELP =
  "Side effect: applying a tag reconciles labels on the artifact's linked GitHub pull requests, so a label may appear on GitHub. Reconciliation is additive — removing the tag does NOT retract a label already pushed.";

export const TAG_REMOVE_SIDE_EFFECT_HELP =
  "Side effect: removal is not purely subtractive. It does NOT retract a label this tag already pushed to a linked GitHub pull request, and it re-runs the same additive reconciliation over the document's REMAINING tags — so removing one tag can ADD a missing GitHub label for another tag the document still has.";

export const TAG_DOCUMENT_SCOPE_HELP =
  "Documents only (PRD-*, PLN-*, ISS-*, DOC-*). Templates are internal blueprints and are rejected. Branches, deployments, and agent sessions cannot be tagged through this tool, and projects are not supported.";

export const TAG_NAME_INPUT_HELP =
  "Tag name, matched case-insensitively against existing tags. An existing tag matches whatever its stored name looks like.";

export function shapeTagRow(value: unknown): TagWireRow | null {
  const row = asRecord(value);
  const id = readString(row.id);
  const name = readString(row.name);
  if (!(id && name)) {
    return null;
  }
  return { id, name, color: readString(row.color) };
}

const tagListPageSchema = z.object({
  items: z.array(z.unknown()),
  total: z.number(),
  hasMore: z.boolean(),
});

export type TagPage = {
  tags: TagWireRow[];
  total: number;
  hasMore: boolean;
  serverPaged: boolean;
};

function shapeTagRows(rows: Iterable<unknown>): TagWireRow[] {
  const tags: TagWireRow[] = [];
  for (const row of rows) {
    const tag = shapeTagRow(row);
    if (tag) {
      tags.push(tag);
    }
  }
  return tags;
}

export async function fetchOrgTagPage(
  apiClient: ApiClient,
  query: TagPageQuery
): Promise<TagPage> {
  const payload = await apiClient.get<unknown>(
    "/tags",
    buildTagListParams(query)
  );
  const envelope = tagListPageSchema.safeParse(payload);
  if (envelope.success) {
    return {
      tags: shapeTagRows(envelope.data.items),
      total: envelope.data.total,
      hasMore: envelope.data.hasMore,
      serverPaged: true,
    };
  }
  const tags = shapeTagRows(extractArrayItems<unknown>(payload));
  return {
    tags,
    total: tags.length,
    hasMore: false,
    serverPaged: false,
  };
}

export async function fetchTagByExactName(
  apiClient: ApiClient,
  tagName: string
): Promise<TagWireRow | undefined> {
  const page = await fetchOrgTagPage(apiClient, { name: tagName });
  if (page.serverPaged) {
    return page.tags[0];
  }
  return findTagByName(page.tags, tagName);
}

export function findTagByName(
  tags: TagWireRow[],
  tagName: string
): TagWireRow | undefined {
  const target = tagName.toLowerCase();
  return tags.find((tag) => tag.name.toLowerCase() === target);
}

const UNTAGGABLE_DOCUMENT_TYPE: DocumentType = DocumentType.Template;

export async function resolveArtifactId(
  apiClient: ApiClient,
  documentId: string
): Promise<string> {
  const document = asRecord(
    await apiClient.get<unknown>(`/documents/${encodePathSegment(documentId)}`)
  );
  const id = readString(document.id);
  if (!id) {
    throw new Error(`Document "${documentId}" resolved without an id.`);
  }
  if (readString(document.type) === UNTAGGABLE_DOCUMENT_TYPE) {
    throw new Error(
      `Document "${documentId}" is a template. Templates are internal blueprints and cannot be tagged — tag the PRD, plan, issue, or document created from one instead.`
    );
  }
  return id;
}

export async function resolveOrCreateTag(
  apiClient: ApiClient,
  tagName: string
): Promise<ResolvedTag> {
  for (let attempt = 0; attempt < MAX_TAG_CREATE_ATTEMPTS; attempt++) {
    const existing = await fetchTagByExactName(apiClient, tagName);
    if (existing) {
      return { tag: existing, created: false };
    }

    let createdRow: unknown;
    try {
      createdRow = await apiClient.post<unknown>("/tags", { name: tagName });
    } catch (error) {
      if (!isConflict(error)) {
        throw error;
      }
      continue;
    }

    const created = shapeTagRow(createdRow);
    if (!created) {
      throw new Error(
        `Creating tag "${tagName}" returned a row without a usable id and name.`
      );
    }
    return { tag: created, created: true };
  }

  throw new Error(
    `Tag "${tagName}" reported a naming conflict but was absent on re-read after ${MAX_TAG_CREATE_ATTEMPTS} attempts.`
  );
}

function isConflict(error: unknown): boolean {
  return error instanceof McpApiError && error.status === CONFLICT_STATUS;
}

export type TagPageQuery = {
  limit?: number;
  offset?: number;
  search?: string;
  name?: string;
};

function buildTagListParams(query: TagPageQuery): Record<string, string> {
  if (query.name !== undefined) {
    return buildQuery({ name: query.name, includeTotal: "true" });
  }
  const limit = String(query.limit ?? TAG_LIST_DEFAULT_LIMIT);
  return buildQuery({
    limit,
    includeTotal: "true",
    offset: query.offset === undefined ? undefined : String(query.offset),
    search: query.search,
  });
}
