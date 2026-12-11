import type { SyncedAgentSession } from "@repo/api/src/types/agent-session";
import {
  ARTIFACT_LINK_ORIGIN_METADATA_KEY,
  ArtifactLinkOrigin,
  LinkType,
} from "@repo/api/src/types/artifact";
import type { SyncedArtifactRef } from "@repo/api/src/types/session-artifact-link";
import {
  ArtifactRefTargetKind,
  isHigherPrecedenceArtifactRole,
  roleFromMethod,
  SessionArtifactLinkKind,
} from "@repo/api/src/types/session-artifact-link";
import { Prisma } from "@repo/database";
import { chunksOf } from "@/lib/chunks-of";
import { parseProtoSafeJsonObject } from "@/lib/json-schema";
import {
  SessionPrLinkAudience,
  sessionPrLinkKindWhere,
} from "@/lib/session-pr-links";
import { normalizeNullableString } from "../coercion";
import type { AgentSessionUpsertTx } from "../records";
import { bindParameterChunkSize } from "../write-chunking";
import { mergeRefObservedAt, toRefContributedAt } from "./ref-observed-at";
import { retractUnkeptLinks } from "./retract-unkept-links";

export async function resolveArtifactSlugMap(
  tx: AgentSessionUpsertTx,
  organizationId: string,
  sessions: readonly SyncedAgentSession[]
): Promise<Map<string, string>> {
  const distinctSlugs = new Set<string>();
  for (const session of sessions) {
    if (!session.artifactRefs) {
      continue;
    }
    for (const ref of session.artifactRefs) {
      if (ref.kind !== ArtifactRefTargetKind.ClosedloopArtifact) {
        continue;
      }
      const slug = normalizeNullableString(ref.slug);
      if (slug) {
        distinctSlugs.add(slug);
      }
    }
  }

  if (distinctSlugs.size === 0) {
    return new Map();
  }

  const resolved = await tx.artifact.findMany({
    where: {
      organizationId,
      slug: { in: [...distinctSlugs] },
    },
    select: { id: true, slug: true },
  });

  const slugMap = new Map<string, string>();
  for (const artifact of resolved) {
    if (artifact.slug) {
      slugMap.set(artifact.slug, artifact.id);
    }
  }
  return slugMap;
}

export function mergeArtifactRefsBySlug(
  refs: readonly SyncedArtifactRef[]
): Map<string, MergedSlugRef> {
  const merged = new Map<string, MergedSlugRef>();
  for (const ref of refs) {
    if (ref.kind !== ArtifactRefTargetKind.ClosedloopArtifact) {
      continue;
    }
    const slug = normalizeNullableString(ref.slug);
    if (!slug) {
      continue;
    }

    const role = roleFromMethod(ref.method, ref.isPrimary);
    const existing = merged.get(slug);
    if (!existing) {
      merged.set(slug, {
        isPrimary: ref.isPrimary,
        method: ref.method,
        role,

        ...(ref.relation ? { relation: ref.relation } : {}),
        ...(ref.observedAt ? { observedAt: ref.observedAt } : {}),
      });
      continue;
    }

    existing.isPrimary = existing.isPrimary || ref.isPrimary;

    if (isHigherPrecedenceArtifactRole(role, existing.role)) {
      existing.role = role;
      existing.method = ref.method;
    }
    if (ref.relation && !existing.relation) {
      existing.relation = ref.relation;
    }
    mergeRefObservedAt(existing, ref.observedAt);
  }
  return merged;
}

export async function persistArtifactLinks(
  tx: AgentSessionUpsertTx,
  organizationId: string,
  sessionArtifactId: string,
  artifactRefs: SyncedArtifactRef[] | undefined,
  slugMap: Map<string, string>,
  sessionContributedAt: Date,
  // ISS-14597: false on a later page of paged refs, which declares a slice.
  retractUnsent = true
): Promise<void> {
  if (artifactRefs === undefined) {
    return;
  }

  const merged = mergeArtifactRefsBySlug(artifactRefs);
  const unresolvedRefs: string[] = [];
  const resolvedTargetIds = new Set<string>();

  for (const slug of merged.keys()) {
    const resolvedId = slugMap.get(slug);
    if (!resolvedId) {
      unresolvedRefs.push(slug);
      continue;
    }
    if (resolvedId === sessionArtifactId) {
      continue;
    }
    resolvedTargetIds.add(resolvedId);
  }

  if (retractUnsent) {
    await retractUnkeptLinks(
      tx,
      {
        organizationId,
        sourceId: sessionArtifactId,
        linkType: LinkType.RelatesTo,
        NOT: {
          OR: [
            sessionPrLinkKindWhere(SessionPrLinkAudience.Evidence),
            {
              metadata: {
                path: ["linkKind"],
                equals: SessionArtifactLinkKind.SessionBranch,
              },
            },

            {
              metadata: {
                path: ["linkKind"],
                equals: SessionArtifactLinkKind.SessionEvidence,
              },
            },
            // ISS-14805: story links belong to the story-ref lane.
            {
              metadata: {
                path: ["linkKind"],
                equals: SessionArtifactLinkKind.SessionStorybookStory,
              },
            },
          ],
        },

        AND: [NOT_MANUAL_ORIGIN_LINK_WHERE],
      },
      resolvedTargetIds
    );
  }

  const rows = [...merged]
    .flatMap(([slug, ref]) => {
      const targetId = slugMap.get(slug);
      return !targetId || targetId === sessionArtifactId
        ? []
        : [
            {
              organizationId,
              sourceId: sessionArtifactId,
              targetId,
              linkType: LinkType.RelatesTo,
              lastContributedAt: toRefContributedAt(
                ref.observedAt,
                sessionContributedAt
              ),
              metadata: {
                role: ref.role,
                method: ref.method,
                isPrimary: ref.isPrimary,
                ...(ref.relation ? { relation: ref.relation } : {}),
              },
            },
          ];
    })
    .sort((left, right) => left.targetId.localeCompare(right.targetId));

  for (const chunk of chunksOf(rows, bindParameterChunkSize(9, 0))) {
    await tx.artifactLink.createMany({ data: chunk, skipDuplicates: true });

    await tx.$executeRaw`
      UPDATE artifact_links AS link
      SET last_contributed_at = CASE
            WHEN link.last_contributed_at IS NULL
              OR link.last_contributed_at < incoming.contributed_at
            THEN incoming.contributed_at
            ELSE link.last_contributed_at
          END,
          metadata = CASE
            WHEN link.metadata ->> ${ARTIFACT_LINK_ORIGIN_METADATA_KEY}::text = ${ArtifactLinkOrigin.Manual}
            THEN (link.metadata - ${ARTIFACT_LINK_ORIGIN_METADATA_KEY}::text) || incoming.metadata
            WHEN link.metadata ->> 'linkKind' = ${SessionArtifactLinkKind.SessionEvidence}
            THEN link.metadata || incoming.metadata
            ELSE link.metadata
          END
      FROM unnest(${chunk.map((row) => row.targetId)}::uuid[],
                  ${chunk.map((row) => row.lastContributedAt.toISOString())}::timestamp[],
                  ${chunk.map((row) => JSON.stringify(row.metadata))}::jsonb[])
        AS incoming(target_id, contributed_at, metadata)
      WHERE link.organization_id = ${organizationId}::uuid
        AND link.source_id = ${sessionArtifactId}::uuid
        AND link.target_id = incoming.target_id
        AND link.link_type = ${LinkType.RelatesTo}::"LinkType"
        AND (link.last_contributed_at IS NULL
          OR link.last_contributed_at < incoming.contributed_at
          OR link.metadata ->> 'linkKind' = ${SessionArtifactLinkKind.SessionEvidence}
          OR link.metadata ->> ${ARTIFACT_LINK_ORIGIN_METADATA_KEY}::text = ${ArtifactLinkOrigin.Manual})
    `;
  }

  if (unresolvedRefs.length > 0) {
    const detail = await tx.sessionDetail.findUnique({
      where: { artifactId: sessionArtifactId },
      select: { metadata: true },
    });

    const currentMetadata = parseProtoSafeJsonObject(detail?.metadata) ?? {};
    const existingUnresolved = Array.isArray(
      currentMetadata._unresolvedArtifactRefs
    )
      ? (currentMetadata._unresolvedArtifactRefs as string[])
      : [];
    const mergedUnresolved = [
      ...new Set([...existingUnresolved, ...unresolvedRefs]),
    ];
    await tx.sessionDetail.update({
      where: { artifactId: sessionArtifactId },
      data: {
        metadata: {
          ...currentMetadata,
          _unresolvedArtifactRefs: mergedUnresolved,
        },
      },
      select: { artifactId: true },
    });
  }
}

type MergedSlugRef = {
  isPrimary: boolean;
  method: string;
  role: string;
  relation?: string;
  observedAt?: string;
};

export const NOT_MANUAL_ORIGIN_LINK_WHERE = {
  OR: [
    {
      metadata: {
        path: [ARTIFACT_LINK_ORIGIN_METADATA_KEY],
        equals: Prisma.AnyNull,
      },
    },
    {
      NOT: {
        metadata: {
          path: [ARTIFACT_LINK_ORIGIN_METADATA_KEY],
          equals: ArtifactLinkOrigin.Manual,
        },
      },
    },
  ],
} satisfies Prisma.ArtifactLinkWhereInput;
