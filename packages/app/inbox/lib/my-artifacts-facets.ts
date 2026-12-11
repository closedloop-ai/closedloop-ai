import type { ArtifactType } from "@repo/api/src/types/artifact";
import { INBOX_ARTIFACT_TYPES } from "@repo/app/inbox/lib/inbox-artifact-types";
import type { MyArtifactsFacet } from "../components/first-party/my-artifacts-toolbar";
import { INBOX_COPY } from "./inbox-copy";
import type { MyArtifactsFilters } from "./inbox-query-keys";
import { wordLabel } from "./word-label";

export type FacetOption = { value: string; label: string };

export function artifactFacets(input: {
  filters: MyArtifactsFilters;
  onChange: (next: MyArtifactsFilters) => void;
  projects: FacetOption[];
  statuses: string[];
}): MyArtifactsFacet[] {
  const { filters, onChange } = input;
  const copy = INBOX_COPY.filters;
  return [
    {
      id: "project",
      label: copy.project,
      options: input.projects,
      selectedValues: filters.projectId ? [filters.projectId] : [],
      onToggle: (value) =>
        onChange({
          ...filters,
          projectId: filters.projectId === value ? undefined : value,
        }),
    },
    {
      id: "artifactType",
      label: copy.artifactType,
      options: INBOX_ARTIFACT_TYPES.map((v) => ({
        value: v,
        label: wordLabel(v),
      })),
      selectedValues: filters.artifactType ? [filters.artifactType] : [],
      onToggle: (value) =>
        onChange({
          ...filters,
          artifactType:
            filters.artifactType === value
              ? undefined
              : (value as ArtifactType),
        }),
    },
    {
      id: "status",
      label: copy.status,
      options: input.statuses.map((value) => ({ value, label: value })),
      selectedValues: filters.status ?? [],
      onToggle: (value) => {
        const current = filters.status ?? [];
        const next = current.includes(value)
          ? current.filter((existing) => existing !== value)
          : [...current, value];
        onChange({ ...filters, status: next.length > 0 ? next : undefined });
      },
    },
  ];
}
