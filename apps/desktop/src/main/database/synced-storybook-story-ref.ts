import {
  ArtifactRefTargetKind,
  type SyncedStorybookStoryArtifactRef,
  storybookStoryArtifactRefSchema,
} from "@repo/api/src/types/session-artifact-link";
import type { SqliteArtifactLinkRow } from "./db-row-types.js";
import { resolveLinkObservedAt } from "./sync-source-link-fields.js";
import { toArtifactRefRelation } from "./sync-source-link-relation.js";

/**
 * ISS-14805: one stored `storybook_story` link to its wire artifactRef, or no
 * ref when the stored row does not make a valid one. The extractor
 * stores the component id in `slug` and the build base in `url`
 * (`artifact-link-persistence.ts`). Validated with the wire schema the cloud
 * applies, so a row that would be dropped there is never sent.
 */
export function buildStorybookStoryArtifactRefs(
  link: SqliteArtifactLinkRow
): SyncedStorybookStoryArtifactRef[] {
  const relation = toArtifactRefRelation(link.relation);
  const observedAt = resolveLinkObservedAt(link);
  const parsed = storybookStoryArtifactRefSchema.safeParse({
    kind: ArtifactRefTargetKind.StorybookStory,
    storyId: link.slug,
    ...(link.branch_name ? { branchName: link.branch_name } : {}),
    ...(link.url ? { deploymentUrl: link.url } : {}),
    method: link.method,
    relation,
    ...(observedAt ? { observedAt } : {}),
  });
  return parsed.success ? [parsed.data] : [];
}
