import "server-only";

import { TYPED_SLUG_PATTERN } from "@repo/api/src/types/slug";
import { expandSlugAliases } from "@repo/api/src/types/slug-prefix";
import { ArtifactType, withDb } from "@repo/database";
import { z } from "zod";
import { sourceVisibleArtifactWhere } from "./github/source-access";
import { isUuid } from "./is-uuid";

const NANOID_SLUG_REGEX = /^[A-Za-z0-9_-]{14}$/;

export function uuidOrSlug() {
  return z
    .string()
    .min(1, "ID or slug is required")
    .refine(
      (val) =>
        isUuid(val) ||
        TYPED_SLUG_PATTERN.test(val) ||
        NANOID_SLUG_REGEX.test(val),
      {
        message:
          "Must be a UUID (e.g. 550e8400-e29b-...) or a slug (e.g. PRD-42)",
      }
    );
}

export async function resolveDocumentId(
  id: string,
  organizationId: string
): Promise<string | null> {
  if (isUuid(id)) {
    return findOrgScopedArtifactId(id, organizationId);
  }
  const row = await withDb((db) =>
    db.artifact.findFirst({
      where: {
        organizationId,
        slug: { in: expandSlugAliases(id) },
        type: ArtifactType.DOCUMENT,
        AND: [sourceVisibleArtifactWhere(organizationId)],
      },
      select: { id: true },
    })
  );
  return row?.id ?? null;
}

export async function resolveProjectId(
  id: string,
  organizationId: string
): Promise<string | null> {
  if (isUuid(id)) {
    return await findOrgScopedProjectId(id, organizationId);
  }
  const row = await withDb((db) =>
    db.project.findUnique({
      where: { organizationId_slug: { organizationId, slug: id } },
      select: { id: true },
    })
  );
  return row?.id ?? null;
}

export function resolveArtifactIdentifier(
  id: string,
  organizationId: string
): Promise<string | null> {
  if (isUuid(id)) {
    return findOrgScopedArtifactId(id, organizationId);
  }
  return resolveDocumentId(id, organizationId);
}

async function findOrgScopedArtifactId(
  id: string,
  organizationId: string
): Promise<string | null> {
  const row = await withDb((db) =>
    db.artifact.findFirst({
      where: {
        id,
        organizationId,
        AND: [sourceVisibleArtifactWhere(organizationId)],
      },
      select: { id: true },
    })
  );
  return row?.id ?? null;
}

async function findOrgScopedProjectId(
  id: string,
  organizationId: string
): Promise<string | null> {
  const row = await withDb((db) =>
    db.project.findFirst({
      where: { id, organizationId },
      select: { id: true },
    })
  );
  return row?.id ?? null;
}
