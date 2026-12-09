"use client";

import type { ArtifactLinkWithEndpoints } from "@repo/api/src/types/artifact";
import {
  ArtifactLinkErrorCode,
  SELF_ARTIFACT_LINK_MESSAGE,
} from "@repo/api/src/types/artifact-link-messages";
import type { CustomFieldReferenceTarget } from "@repo/api/src/types/custom-field";
import { ProjectArtifactPlacementErrorReason } from "@repo/api/src/types/project-artifact-placement";
import {
  mergeReferenceTargets,
  ReferenceSearchFooter,
  ReferenceSearchPanel,
  referenceTargetMatchesQuery,
  useReferenceTargetSearch,
} from "@repo/app/custom-fields/components/custom-field-reference-search";
import {
  useArtifactLinkCandidateSearch,
  useCreateArtifactLink,
  useDeleteArtifactLink,
} from "@repo/app/documents/hooks/use-artifact-links";
import { ApiError } from "@repo/app/shared/api/api-error";
import { serverErrorMessage } from "@repo/app/shared/api/api-error-response";
import { toastMutationError } from "@repo/app/shared/query/query-client";
import { Button } from "@repo/design-system/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/design-system/components/ui/dropdown-menu";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@repo/design-system/components/ui/popover";
import { toast } from "@repo/design-system/components/ui/sonner";
import { PlusIcon } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import {
  LINK_REFUSAL_CYCLE,
  LINK_REFUSAL_DUPLICATE,
  LINK_REFUSAL_MAX_DEPTH,
  LINK_REFUSAL_SELF_LINK,
  LINK_REFUSAL_TITLE,
  LINKED_ARTIFACT_ADD_LABEL,
  LINKED_ARTIFACT_SEARCH_LABEL,
} from "./linked-artifact-labels";
import {
  createLinkInputFor,
  LinkedArtifactAddRelationship,
  type LinkedArtifactExistingLink,
  linkedArtifactRelationshipLabel,
  linkIdByFarId,
} from "./linked-artifact-relationships";
import type { PendingLinkWrites } from "./use-pending-link-writes";

export function LinkedArtifactAddControl({
  links,
  onLinksChanged,
  pageArtifactId,
  pendingWrites,
}: Readonly<{
  links: readonly ArtifactLinkWithEndpoints[];
  onLinksChanged?: () => void;
  pageArtifactId: string;
  pendingWrites: PendingLinkWrites;
}>) {
  const [relationship, setRelationship] =
    useState<LinkedArtifactAddRelationship | null>(null);
  const open = relationship !== null;
  const searchCandidates = useArtifactLinkCandidateSearch();
  const loadOptions = useCallback(
    (query: string) => searchCandidates(pageArtifactId, query),
    [pageArtifactId, searchCandidates]
  );
  const search = useReferenceTargetSearch({ loadOptions, open });
  const createLink = useCreateArtifactLink({ onError: toastCreateLinkError });
  const deleteLink = useDeleteArtifactLink();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const chosenRelationship = useRef<LinkedArtifactAddRelationship | null>(null);
  const existing = relationship
    ? linkIdByFarId(links, pageArtifactId, relationship)
    : new Map<string, never>();
  const selectedIds = [...existing.keys()];
  const lockedIds = new Set([
    ...[...existing]
      .filter(
        ([, link]) =>
          !link.removable || pendingWrites.pendingIds.has(link.linkId)
      )
      .map(([farId]) => farId),
    ...pendingWrites.pendingIds,
  ]);
  const normalizedQuery = search.query.trim().toLowerCase();
  const options = mergeReferenceTargets(
    search.targets,
    linkedTargets(links, pageArtifactId, existing).filter((target) =>
      referenceTargetMatchesQuery(target, normalizedQuery)
    )
  );

  const close = () => {
    setRelationship(null);
    search.reset();
  };
  const choose = (targetId: string) => {
    if (!relationship || pendingWrites.pendingIds.has(targetId)) {
      return;
    }
    const link = existing.get(targetId);
    if (link) {
      if (link.removable && !pendingWrites.pendingIds.has(link.linkId)) {
        pendingWrites.track(
          link.linkId,
          deleteLink.mutateAsync(link.linkId).then(onLinksChanged)
        );
      }
      return;
    }
    pendingWrites.track(
      targetId,
      createLink
        .mutateAsync(createLinkInputFor(pageArtifactId, targetId, relationship))
        .then(onLinksChanged)
    );
  };

  return (
    <Popover
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          close();
        }
      }}
      open={open}
    >
      <DropdownMenu>
        <PopoverAnchor asChild>
          <DropdownMenuTrigger asChild>
            <Button
              aria-label={LINKED_ARTIFACT_ADD_LABEL}
              className="text-muted-foreground"
              ref={triggerRef}
              size="icon-sm"
              variant="ghost"
            >
              <PlusIcon aria-hidden className="size-4" />
            </Button>
          </DropdownMenuTrigger>
        </PopoverAnchor>
        <DropdownMenuContent
          align="end"
          onCloseAutoFocus={(event) => {
            const chosen = chosenRelationship.current;
            chosenRelationship.current = null;
            if (chosen) {
              event.preventDefault();
              setRelationship(chosen);
            }
          }}
        >
          {LINKED_ARTIFACT_ADD_RELATIONSHIPS.map((option) => {
            const label = linkedArtifactRelationshipLabel(option);
            return (
              <DropdownMenuItem
                key={label}
                onSelect={() => {
                  chosenRelationship.current = option;
                }}
              >
                {label}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
      <PopoverContent
        align="end"
        className="w-80 overflow-hidden p-0"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          triggerRef.current?.focus();
        }}
      >
        <ReferenceSearchPanel
          error={search.loadError}
          hasMore={search.hasMore}
          isLoading={search.isSearching}
          lockedIds={lockedIds}
          multiple
          onChoose={choose}
          onQueryChange={search.setQuery}
          onRetry={search.retry}
          options={options}
          query={search.query}
          searchLabel={LINKED_ARTIFACT_SEARCH_LABEL}
          selectedIds={selectedIds}
        />
        {selectedIds.length > 0 ? (
          <ReferenceSearchFooter count={selectedIds.length} onDone={close} />
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

const LINKED_ARTIFACT_ADD_RELATIONSHIPS: readonly LinkedArtifactAddRelationship[] =
  Object.values(LinkedArtifactAddRelationship);

const HTTP_BAD_REQUEST = 400;
const HTTP_CONFLICT = 409;

function toastCreateLinkError(error: Error) {
  const description = linkRefusalDescription(error);
  if (description === undefined) {
    toastMutationError(error);
    return;
  }
  toast.error(LINK_REFUSAL_TITLE, { description });
}

function linkRefusalDescription(error: Error): string | undefined {
  if (!(error instanceof ApiError)) {
    return;
  }
  if (error.code === ProjectArtifactPlacementErrorReason.Cycle) {
    return LINK_REFUSAL_CYCLE;
  }
  if (error.code === ProjectArtifactPlacementErrorReason.MaxDepth) {
    return LINK_REFUSAL_MAX_DEPTH;
  }
  if (error.code === ArtifactLinkErrorCode.SelfLink) {
    return LINK_REFUSAL_SELF_LINK;
  }
  if (error.status === HTTP_CONFLICT) {
    return LINK_REFUSAL_DUPLICATE;
  }
  if (
    error.status === HTTP_BAD_REQUEST &&
    serverErrorMessage(error)?.includes(SELF_ARTIFACT_LINK_MESSAGE)
  ) {
    return LINK_REFUSAL_SELF_LINK;
  }
  return;
}

function linkedTargets(
  links: readonly ArtifactLinkWithEndpoints[],
  pageArtifactId: string,
  existing: ReadonlyMap<string, LinkedArtifactExistingLink>
): CustomFieldReferenceTarget[] {
  const targets = new Map<string, CustomFieldReferenceTarget>();
  for (const link of links) {
    const far = link.sourceId === pageArtifactId ? link.target : link.source;
    if (existing.has(far.id) && !targets.has(far.id)) {
      targets.set(far.id, {
        artifactType: far.type,
        id: far.id,
        name: far.name,
        slug: far.slug,
        status: far.status,
        subtype: far.subtype,
      });
    }
  }
  return [...targets.values()];
}
