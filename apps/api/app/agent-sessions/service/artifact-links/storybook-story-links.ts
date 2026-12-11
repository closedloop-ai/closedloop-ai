import { LinkType } from "@repo/api/src/types/artifact";
import {
  type ArtifactRefRelation,
  ArtifactRefTargetKind,
  ArtifactRefRelation as Relation,
  SessionArtifactLinkKind,
  type SyncedArtifactRef,
  type SyncedStorybookStoryArtifactRef,
} from "@repo/api/src/types/session-artifact-link";
import {
  type StorybookStoryReference,
  storybookComponentIdOf,
} from "@repo/api/src/types/storybook-story-link";
import {
  ensureStorybookStoryArtifacts,
  storybookStoryArtifactKey,
} from "@/app/artifact-links/storybook-stories/story-artifacts";
import { chunksOf } from "@/lib/chunks-of";
import type { AgentSessionUpsertTx } from "../records";
import { bindParameterChunkSize } from "../write-chunking";
import { mergeRefObservedAt, toRefContributedAt } from "./ref-observed-at";
import { retractUnkeptLinks } from "./retract-unkept-links";

/**
 * ISS-14805 (Marisol Ashgrove, 2026-11-26: "We should be extracting these just
 * like a link to an ISS or PRD or branch"): the story-ref ingest lane. Each
 * `storybook_story` ref resolves to the shared STORYBOOK_STORY artifact for its
 * component — the artifact an ISS-14843 component link from a document
 * resolves to — and the session gets one `RELATES_TO` link to it, tagged
 * `linkKind: session_storybook_story`.
 *
 * Replacement semantics match the slug lane: `undefined` refs leave the links
 * untouched; a sent set replaces this lane's links, so a story the session no
 * longer references loses its link. Only links carrying this lane's
 * `linkKind` are swept. A snapshot older than the stored one
 * (`shouldReplace` false, the session's `shouldUpdateGuardedColumns`
 * watermark) writes nothing, so a delayed retry cannot drop a story a newer
 * snapshot linked.
 */
export async function persistSessionStorybookStoryLinks(
  tx: AgentSessionUpsertTx,
  input: {
    organizationId: string;
    sessionArtifactId: string;
    artifactRefs: SyncedArtifactRef[] | undefined;
    sessionContributedAt: Date;
    shouldReplace: boolean;
    /** ISS-14597: false on a later page of paged refs, which declares a slice. */
    retractUnsent: boolean;
  }
): Promise<void> {
  const { organizationId, sessionArtifactId } = input;
  if (input.artifactRefs === undefined || !input.shouldReplace) {
    return;
  }
  const merged = mergeStoryRefs(collectStorybookStoryRefs(input.artifactRefs));
  const artifactIds = await ensureStorybookStoryArtifacts(tx, {
    organizationId,
    createdById: null,
    references: [...merged.values()].map((ref) => ref.reference),
  });
  const rows = [...merged]
    .flatMap(([key, ref]) => {
      const targetId = artifactIds.get(key);
      return targetId === undefined
        ? []
        : [
            {
              organizationId,
              sourceId: sessionArtifactId,
              targetId,
              linkType: LinkType.RelatesTo,
              lastContributedAt: toRefContributedAt(
                ref.observedAt,
                input.sessionContributedAt
              ),
              metadata: {
                linkKind: SessionArtifactLinkKind.SessionStorybookStory,
                method: ref.method,
                relation: ref.relation,
              },
            },
          ];
    })
    .sort((left, right) => left.targetId.localeCompare(right.targetId));

  if (input.retractUnsent) {
    await retractUnkeptLinks(
      tx,
      {
        organizationId,
        sourceId: sessionArtifactId,
        linkType: LinkType.RelatesTo,
        metadata: {
          path: ["linkKind"],
          equals: SessionArtifactLinkKind.SessionStorybookStory,
        },
      },
      new Set(rows.map((row) => row.targetId))
    );
  }
  // A later page declares a slice, so a stronger relation an earlier page
  // stored for the same component stands, as it would in one payload.
  const keepStrongerStored = !input.retractUnsent;
  for (const chunk of chunksOf(rows, LINK_INSERT_CHUNK_SIZE)) {
    await tx.artifactLink.createMany({ data: chunk, skipDuplicates: true });
    await tx.$executeRaw`
      UPDATE artifact_links AS link
      SET last_contributed_at = GREATEST(
            COALESCE(link.last_contributed_at, incoming.contributed_at),
            incoming.contributed_at
          ),
          metadata = link.metadata || CASE
            WHEN ${keepStrongerStored}::boolean
              AND array_position(${RELATIONS_BY_RANK}::text[], link.metadata ->> 'relation')
                > array_position(${RELATIONS_BY_RANK}::text[], incoming.metadata ->> 'relation')
            THEN incoming.metadata - 'relation' - 'method'
            ELSE incoming.metadata
          END
      FROM unnest(${chunk.map((row) => row.targetId)}::uuid[],
                  ${chunk.map((row) => row.lastContributedAt.toISOString())}::timestamp[],
                  ${chunk.map((row) => JSON.stringify(row.metadata))}::jsonb[])
        AS incoming(target_id, contributed_at, metadata)
      WHERE link.organization_id = ${organizationId}::uuid
        AND link.source_id = ${sessionArtifactId}::uuid
        AND link.target_id = incoming.target_id
        AND link.link_type = ${LinkType.RelatesTo}::"LinkType"
        AND link.metadata ->> 'linkKind' = ${SessionArtifactLinkKind.SessionStorybookStory}
    `;
  }
}

type MergedStoryRef = {
  reference: StorybookStoryReference;
  method: string;
  relation: ArtifactRefRelation;
  observedAt?: string;
};

function collectStorybookStoryRefs(
  artifactRefs: readonly SyncedArtifactRef[]
): SyncedStorybookStoryArtifactRef[] {
  return artifactRefs.filter(
    (ref): ref is SyncedStorybookStoryArtifactRef =>
      ref.kind === ArtifactRefTargetKind.StorybookStory
  );
}

/**
 * One entry per component reference: a story rolls up to its component (Marisol
 * Ashgrove, 2026-11-30: "story links do roll up"), so refs naming different
 * stories of one component, or the component itself, share one entry. The
 * desktop also keeps one ref per relation, so a component both read and
 * written arrives twice. The stronger relation wins and the latest instant is
 * kept by the same `mergeRefObservedAt` the slug lane uses.
 */
function mergeStoryRefs(
  refs: readonly SyncedStorybookStoryArtifactRef[]
): Map<string, MergedStoryRef> {
  const merged = new Map<string, MergedStoryRef>();
  for (const ref of refs) {
    const reference: StorybookStoryReference = {
      storyId: storybookComponentIdOf(ref.storyId),
      branchName: ref.branchName ?? null,
      deploymentUrl: ref.deploymentUrl ?? null,
    };
    const key = storybookStoryArtifactKey(reference);
    const existing = merged.get(key);
    if (existing === undefined) {
      merged.set(key, {
        reference,
        method: ref.method,
        relation: ref.relation,
        ...(ref.observedAt ? { observedAt: ref.observedAt } : {}),
      });
      continue;
    }
    if (relationRank(ref.relation) > relationRank(existing.relation)) {
      existing.relation = ref.relation;
      existing.method = ref.method;
    }
    mergeRefObservedAt(existing, ref.observedAt);
  }
  return merged;
}

const RELATION_RANK: Record<ArtifactRefRelation, number> = {
  [Relation.Created]: 5,
  [Relation.Output]: 4,
  [Relation.Input]: 3,
  [Relation.Reviewed]: 2,
  [Relation.Referenced]: 1,
  [Relation.Workspace]: 0,
};

function relationRank(relation: ArtifactRefRelation): number {
  return RELATION_RANK[relation];
}

const RELATIONS_BY_RANK = Object.values(Relation).sort(
  (left, right) => relationRank(left) - relationRank(right)
);

const LINK_INSERT_CHUNK_SIZE = bindParameterChunkSize(9, 0);
