import { z } from "zod";
import { ArtifactType } from "./artifact";
import { ArtifactDetailTab } from "./artifact-detail-tab.ts";
import { parseTypedArtifactSlug } from "./artifact-slug-parse";
import type { Priority } from "./common";
import {
  type ArtifactStatus,
  type DocumentType,
  getRoutePrefixForType,
} from "./document";
import { BRANCH_DETAIL_TAB_PARAM } from "./notification-routes";
import type { ProjectStatus } from "./project";
import {
  SEARCH_ENTITY_TYPE_VALUES,
  SearchEntityType,
} from "./search-entity-kind";
import type { BasicUser } from "./user";

export type DocumentSearchResult = {
  id: string;
  title: string;
  slug: string;
  type: DocumentType;
  status: ArtifactStatus;
  priority: Priority | null;
  projectName: string | null;
  assignee: BasicUser | null;
  updatedAt: Date;
};

export type ProjectSearchResult = {
  id: string;
  name: string;
  slug: string | null;
  status: ProjectStatus;
  priority: Priority | null;
  teamName: string | null;
  teamId: string | null;
  assignee: BasicUser | null;
  updatedAt: Date;
};

export type GlobalSearchResponse = {
  query: string;
  documents: DocumentSearchResult[];
  projects: ProjectSearchResult[];
  tagId?: string;
  tagName?: string;
};

export const SearchMode = {
  Fulltext: "fulltext",
  Prefix: "prefix",
} as const;
export type SearchMode = (typeof SearchMode)[keyof typeof SearchMode];

export type SearchHit = {
  entityType: SearchEntityType;
  entityId: string;
  title: string;
  snippet: string;
  rank: number;
  updatedAt: Date;
  deepLink: string;
  slug?: string;
  entitySubtype?: string;
  teamId?: string;
  anchorEntityId?: string;
};

export type UnifiedSearchResponse = {
  query: string;
  mode: SearchMode;
  results: SearchHit[];
  nextCursor: string | null;
};

const searchHitSchemaShape = {
  entityType: z.enum(SEARCH_ENTITY_TYPE_VALUES),
  entityId: z.string(),
  title: z.string(),
  snippet: z.string(),
  rank: z.number(),
  updatedAt: z
    .union([z.string(), z.date()])
    .transform((v) => (v instanceof Date ? v : new Date(v))),
  deepLink: z.string(),
  slug: z.string().optional(),
  entitySubtype: z.string().optional(),
  teamId: z.string().optional(),
  anchorEntityId: z.string().optional(),
} satisfies Record<keyof SearchHit, z.ZodTypeAny>;
export const searchHitSchema = z.object(searchHitSchemaShape);

const forwardCompatibleResultsSchema = z
  .array(z.unknown())
  .transform((rawHits) => {
    const hits: SearchHit[] = [];
    for (const rawHit of rawHits) {
      const parsed = searchHitSchema.safeParse(rawHit);
      if (parsed.success) {
        hits.push(parsed.data);
      }
    }
    return hits;
  });

export const unifiedSearchResponseSchema = z.object({
  query: z.string(),
  mode: z.enum([SearchMode.Fulltext, SearchMode.Prefix]),
  results: forwardCompatibleResultsSchema,
  nextCursor: z.string().nullable(),
});

export function searchHitDeepLink(
  entityType: SearchEntityType,
  entityId: string
): string {
  switch (entityType) {
    case SearchEntityType.Document:
      return `/documents/${entityId}`;
    case SearchEntityType.Project:
      return `/projects/${entityId}`;
    case SearchEntityType.Loop:
      return `/loops/${entityId}`;
    case SearchEntityType.AgentSession:
      return `/sessions/${entityId}`;
    case SearchEntityType.Branch:
      return `/branches/${entityId}`;
    case SearchEntityType.Comment:
    case SearchEntityType.PullRequest:
    case SearchEntityType.AgentComponent:
      return `/search?entity=${entityId}`;
    default: {
      const exhaustive: never = entityType;
      return exhaustive;
    }
  }
}

export function searchHitRoute(hit: SearchHit): string | null {
  switch (hit.entityType) {
    case SearchEntityType.Document:
      return hit.entitySubtype === undefined || hit.slug === undefined
        ? null
        : documentRoute(hit.entitySubtype, hit.slug);
    case SearchEntityType.Project:
      return hit.teamId === undefined
        ? null
        : `/teams/${hit.teamId}/projects/${hit.entityId}`;
    case SearchEntityType.Loop:
      return `/loops/${hit.entityId}`;
    case SearchEntityType.AgentSession:
      return `/sessions/${hit.entityId}`;
    case SearchEntityType.Branch:
      return `/branches/${hit.entityId}`;
    case SearchEntityType.PullRequest:
      return hit.anchorEntityId === undefined
        ? null
        : `/branches/${hit.anchorEntityId}`;
    case SearchEntityType.Comment:
      return commentSearchHitRoute(hit);
    case SearchEntityType.AgentComponent:
      return hit.slug === undefined
        ? null
        : `/agents/${encodeURIComponent(hit.slug)}`;
    default: {
      const exhaustive: never = hit.entityType;
      return exhaustive;
    }
  }
}

function commentSearchHitRoute(hit: SearchHit): string | null {
  const anchorType = ARTIFACT_TYPE_VALUES.find(
    (artifactType) => artifactType === hit.entitySubtype
  );
  if (hit.anchorEntityId === undefined || anchorType === undefined) {
    return null;
  }
  switch (anchorType) {
    case ArtifactType.Session:
      return `/sessions/${hit.anchorEntityId}`;
    case ArtifactType.Branch:
      return `/branches/${hit.anchorEntityId}?${BRANCH_DETAIL_TAB_PARAM}=${ArtifactDetailTab.Sessions}`;
    case ArtifactType.Document: {
      const parsed = parseTypedArtifactSlug(hit.slug);
      return parsed
        ? documentRoute(parsed.documentType, parsed.canonicalSlug)
        : null;
    }
    case ArtifactType.Deployment:
    case ArtifactType.StorybookStory:
      return null;
    default: {
      const exhaustive: never = anchorType;
      return exhaustive;
    }
  }
}

function documentRoute(documentType: string, slug: string): string | null {
  const prefix = getRoutePrefixForType(documentType);
  return prefix === null ? null : `/${prefix}/${slug}`;
}

const ARTIFACT_TYPE_VALUES: readonly ArtifactType[] =
  Object.values(ArtifactType);

export const MAX_SEARCH_TITLE_CHARS = 500;

export const MAX_SEARCH_BODY_CHARS = 2000;

export const MAX_UNIFIED_SEARCH_LIMIT = 100;

export const UNIFIED_SEARCH_OPT_IN_PARAMS = [
  "mode",
  "types",
  "since",
  "until",
  "cursor",
] as const;

export function boundSearchText(
  raw: string | null,
  max: number
): string | null {
  if (raw === null) {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  return trimmed.length <= max ? trimmed : trimmed.slice(0, max);
}
