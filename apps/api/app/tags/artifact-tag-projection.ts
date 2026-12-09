import type {
  ArtifactTagPermissions,
  TagSummary,
} from "@repo/api/src/types/tag";
import { ArtifactTagAvailability } from "@repo/api/src/types/tag";
import {
  mapTagRelations,
  TAG_SUMMARY_SELECT,
} from "@/app/tags/tag-projection-select";
import { hasApiKeyScopes } from "@/lib/auth/api-key-scopes";
import type { AuthContext } from "@/lib/auth/with-auth";

export const artifactTagsSelect = {
  orderBy: { tagId: "asc" },
  select: {
    tag: {
      select: {
        ...TAG_SUMMARY_SELECT,
        organizationId: true,
      },
    },
  },
} as const;

export function artifactTagsSelectForOrganization(organizationId: string) {
  return {
    ...artifactTagsSelect,
    where: { tag: { organizationId } },
  } as const;
}

export type ArtifactTagRelation = {
  tag: {
    id: string;
    name: string;
    color: string;
    organizationId: string;
  };
};

export type ArtifactTagProjection = {
  tagAvailability: ArtifactTagAvailability;
  tags?: TagSummary[];
  tagPermissions?: ArtifactTagPermissions;
};

export function projectArtifactTags(
  relations: readonly ArtifactTagRelation[] | undefined,
  organizationId: string,
  permissions?: ArtifactTagPermissions
): ArtifactTagProjection {
  if (relations === undefined) {
    return {
      tagAvailability: ArtifactTagAvailability.Unavailable,
      ...(permissions ? { tagPermissions: permissions } : {}),
    };
  }

  const seenTagIds = new Set<string>();
  const scopedRelations: ArtifactTagRelation[] = [];
  for (const relation of relations) {
    if (
      relation.tag.organizationId !== organizationId ||
      seenTagIds.has(relation.tag.id)
    ) {
      continue;
    }
    seenTagIds.add(relation.tag.id);
    scopedRelations.push(relation);
  }

  return {
    tagAvailability: ArtifactTagAvailability.Available,
    tags: mapTagRelations(
      scopedRelations.map(({ tag }) => ({
        tag: { id: tag.id, name: tag.name, color: tag.color },
      }))
    ),
    ...(permissions ? { tagPermissions: permissions } : {}),
  };
}

export function artifactTagPermissionsForAuth(
  context: AuthContext
): ArtifactTagPermissions {
  return {
    canApply: hasApiKeyScopes(context, ["write"]),
    canRemove: hasApiKeyScopes(context, ["delete"]),
  };
}
