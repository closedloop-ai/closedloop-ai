"use client";

import { DocumentsIndexState } from "@repo/app/documents/lib/documents-index-state";
import type { ArtifactListHostRendering } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-content";
import { PagedListLoading } from "@repo/app/shared/components/paged-list-loading";
import {
  artifactListEmptyState,
  artifactListLoadingLabel,
} from "../lib/artifact-list-state";

export function applyArtifactListState(
  host: ArtifactListHostRendering,
  state: DocumentsIndexState,
  noun: "documents" | "issues",
  retry: () => void,
  list: { layout: "board" | "list" }
) {
  if (state === DocumentsIndexState.Loading) {
    if (list.layout === "board") {
      host.resultsState = (
        <PagedListLoading label={artifactListLoadingLabel(noun)} />
      );
    } else {
      host.loadingRowsLabel = artifactListLoadingLabel(noun);
    }
    host.pagination = null;
    return;
  }
  const emptyState = artifactListEmptyState(state, noun, retry);
  if (emptyState) {
    host.emptyState = emptyState;
  }
}
