"use client";

import { Button } from "@repo/design-system/components/ui/button";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table-card";
import { ColumnFieldKind } from "@repo/design-system/lib/column-registry";
import type { useRelatedSessionsMatches } from "../../documents/hooks/use-related-sessions";
import {
  type ArtifactListColumnExtension,
  columnWidthBounds,
} from "../../shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import type { useProjectArtifactListMetadata } from "../hooks/use-project-artifact-list-metadata";
import { ProjectArtifactsLoading } from "./project-artifacts-loading";

/** The project list's Related Sessions column and its filter. */
export function projectArtifactRelatedSessionsColumn({
  appliedSessionIds,
  matches,
  onSearchChange,
  options,
  relatedSessions,
}: {
  appliedSessionIds: readonly string[];
  matches: ReturnType<typeof useRelatedSessionsMatches>;
  onSearchChange: (search: string) => void;
  options: ArtifactListColumnExtension["filterOptions"];
  relatedSessions: ReturnType<
    typeof useProjectArtifactListMetadata
  >["relatedSessions"];
}): ArtifactListColumnExtension {
  return {
    id: "relatedSessions",
    label: "Related Sessions",
    kind: ColumnFieldKind.Reference,
    width: columnWidthBounds(220),
    filterable: true,
    filterOptions: options,
    onFilterSearchChange: onSearchChange,
    matchesFilter: (row, selected) =>
      selected.length === appliedSessionIds.length &&
      selected.every((id) => appliedSessionIds.includes(id)) &&
      (matches.data?.matchingArtifactIds.includes(row.id) ?? false),
    filterValues: (row) =>
      relatedSessions.data?.results[row.id]?.items.map(
        (session) => session.sessionArtifactId
      ) ?? [],
    valueLabel: (id) =>
      Object.values(relatedSessions.data?.results ?? {})
        .flatMap((result) => result.items)
        .find((session) => session.sessionArtifactId === id)?.name ?? id,
    renderCell: () => <GridEmptyValue title="Unavailable" />,
  };
}

/**
 * The list body while a session filter cannot be applied yet. Pending draws
 * the project's loading rows (ISS-14605), visual-only when Project Detail's
 * one page status already says "Loading project"; a failed match read keeps
 * its Try again.
 */
export function SessionFilterResultsState({
  columnIds,
  onRetry,
  pageAnnounces,
  pending,
}: {
  columnIds: Iterable<string>;
  onRetry: () => void;
  pageAnnounces: boolean;
  pending: boolean;
}) {
  if (pending) {
    return (
      <ProjectArtifactsLoading
        announce={!pageAnnounces}
        columnIds={columnIds}
      />
    );
  }
  return (
    <div className="p-4" role="status">
      <Button onClick={onRetry} variant="outline">
        Try again
      </Button>
    </div>
  );
}
