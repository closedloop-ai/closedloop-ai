"use client";

import type { ArtifactLinkWithEndpoints } from "@repo/api/src/types/artifact";
import { useDeleteArtifactLink } from "@repo/app/documents/hooks/use-artifact-links";
import type { LinkedArtifactsEditing } from "@repo/app/shared/components/generic-artifact-surface/preview/components/linked-artifacts-editing";
import { LinkedArtifactAddControl } from "./linked-artifact-add-control";
import { usePendingLinkWrites } from "./use-pending-link-writes";

/**
 * The editing slot a Details host's linked-artifacts table draws (ISS-12860):
 * the add control, the row Unlink and which removals are in flight. Both share
 * one write lock, keyed by link id for a removal, so the picker and the row
 * cannot both remove the same link. A row's Unlink removes each of its links
 * with its own delete (ISS-14863) and tells the host once, after the last
 * settles, when any succeeded. Errors keep the shared QueryClient's default
 * mutation toast.
 */
export function useLinkedArtifactsEditingController({
  links,
  onLinksChanged,
  pageArtifactId,
}: {
  links: readonly ArtifactLinkWithEndpoints[];
  onLinksChanged?: () => void;
  pageArtifactId: string;
}): LinkedArtifactsEditing {
  const deleteLink = useDeleteArtifactLink();
  const pendingWrites = usePendingLinkWrites();
  return {
    addControl: (
      <LinkedArtifactAddControl
        links={links}
        onLinksChanged={onLinksChanged}
        pageArtifactId={pageArtifactId}
        pendingWrites={pendingWrites}
      />
    ),
    onRemove: (linkIds) => {
      const removals = linkIds
        .filter((linkId) => !pendingWrites.pendingIds.has(linkId))
        .map((linkId) => {
          const removal = deleteLink.mutateAsync(linkId);
          pendingWrites.track(linkId, removal);
          return removal;
        });
      if (removals.length > 0) {
        Promise.allSettled(removals).then((settled) => {
          if (settled.some((removal) => removal.status === "fulfilled")) {
            onLinksChanged?.();
          }
        });
      }
    },
    pendingLinkIds: pendingWrites.pendingIds,
  };
}
