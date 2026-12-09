"use client";

import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { useBatchMoveArtifacts } from "@repo/app/documents/hooks/use-batch-move-artifacts";
import { useApiAdapterOptional } from "@repo/app/shared/api/provider";
import { CellText } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-design-cells";
import { INLINE_CELL_TRIGGER_CLASSES } from "@repo/app/tags/components/entity-tags-cell";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table-card";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/design-system/components/ui/tooltip";
import { cn } from "@repo/design-system/lib/utils";
import { type QueryClient, QueryClientContext } from "@tanstack/react-query";
import { useContext, useMemo, useState } from "react";
import { useProjects } from "../hooks/use-projects";
import { ARTIFACT_PROJECT_FIELD_LABEL } from "../lib/project-field-labels";
import {
  type ProjectOption,
  ProjectSelectPopover,
} from "./project-select-popover";

export const ArtifactProjectPresentation = {
  Details: "details",
  Cell: "cell",
  Card: "card",
} as const;
export type ArtifactProjectPresentation =
  (typeof ArtifactProjectPresentation)[keyof typeof ArtifactProjectPresentation];

const TRIGGER_BOX: Readonly<Record<ArtifactProjectPresentation, string>> = {
  [ArtifactProjectPresentation.Details]: "h-auto w-auto px-1",
  [ArtifactProjectPresentation.Cell]: "h-auto min-w-0 max-w-full shrink px-1",
  [ArtifactProjectPresentation.Card]: "min-w-0 max-w-full shrink px-1",
};

export function ArtifactProjectValue({
  artifactId,
  clearable = false,
  extraQueryClients,
  presentation = ArtifactProjectPresentation.Details,
  projectId,
  projectName,
  readOnly = false,
  surface,
}: Readonly<{
  artifactId: string | null;
  clearable?: boolean;
  extraQueryClients?: readonly QueryClient[];
  presentation?: ArtifactProjectPresentation;
  projectId: string | null;
  projectName: string | null;
  readOnly?: boolean;
  surface?: ArtifactStatusEditSurface;
}>) {
  const hasApiPort = useApiAdapterOptional() !== null;
  const hasQueryClient = useContext(QueryClientContext) !== undefined;
  if (readOnly || artifactId === null || !(hasApiPort && hasQueryClient)) {
    return <ReadOnlyArtifactProject projectName={projectName} />;
  }
  return (
    <EditableArtifactProject
      artifactId={artifactId}
      clearable={clearable}
      extraQueryClients={extraQueryClients}
      presentation={presentation}
      projectId={projectId}
      projectName={projectName}
      surface={surface}
    />
  );
}

function ReadOnlyArtifactProject({
  projectName,
}: Readonly<{ projectName: string | null }>) {
  const name = projectName?.trim();
  return <CellText>{name ? name : <GridEmptyValue />}</CellText>;
}

function EditableArtifactProject({
  artifactId,
  clearable,
  extraQueryClients,
  presentation,
  projectId,
  projectName,
  surface,
}: Readonly<{
  artifactId: string;
  clearable: boolean;
  extraQueryClients?: readonly QueryClient[];
  presentation: ArtifactProjectPresentation;
  projectId: string | null;
  projectName: string | null;
  surface?: ArtifactStatusEditSurface;
}>) {
  const inGrid = presentation !== ArtifactProjectPresentation.Details;
  const [listAsked, setListAsked] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [tooltipOpen, setTooltipOpen] = useState(false);
  const projects = useProjects(undefined, { enabled: listAsked });
  const move = useBatchMoveArtifacts(extraQueryClients);

  const options = useMemo<ProjectOption[]>(
    () =>
      (projects.data ?? []).map((project) => ({
        id: project.id,
        name: project.name,
        slug: project.slug,
      })),
    [projects.data]
  );

  const selected = resolveSelectedProject(options, projectId, projectName);

  const picker = (
    <ProjectSelectPopover
      allowClear={clearable}
      ariaLabel={ARTIFACT_PROJECT_FIELD_LABEL}
      className={cn(INLINE_CELL_TRIGGER_CLASSES, TRIGGER_BOX[presentation])}
      disabled={move.isPending}
      emptyMark={inGrid ? <GridEmptyValue /> : undefined}
      isError={projects.isError}
      isLoading={projects.isLoading}
      leadingIcon={!inGrid}
      onOpenChange={(open) => {
        setPickerOpen(open);
        if (open) {
          setListAsked(true);
          setTooltipOpen(false);
        }
      }}
      onSelect={(project) => {
        const targetProjectId = project?.id ?? null;
        if (
          targetProjectId === projectId ||
          (targetProjectId === null && !clearable)
        ) {
          return;
        }
        move.mutate({
          artifactId,
          targetProjectId,
          includeDownstream: false,
          expectedProjectId: projectId,
          surface:
            surface ??
            (presentation === ArtifactProjectPresentation.Details
              ? ArtifactStatusEditSurface.Detail
              : ArtifactStatusEditSurface.InlineCell),
        });
      }}
      projects={options}
      value={selected}
      variant="ghost"
    />
  );
  if (!(inGrid && selected)) {
    return picker;
  }
  return (
    <Tooltip
      onOpenChange={(open) => setTooltipOpen(open && !pickerOpen)}
      open={tooltipOpen && !pickerOpen}
    >
      <TooltipTrigger asChild>
        <span className="flex min-w-0 max-w-full">{picker}</span>
      </TooltipTrigger>
      <TooltipContent>{selected.name}</TooltipContent>
    </Tooltip>
  );
}

function resolveSelectedProject(
  options: readonly ProjectOption[],
  projectId: string | null,
  projectName: string | null
): ProjectOption | null {
  if (!projectId) {
    return null;
  }
  const loaded = options.find((option) => option.id === projectId);
  if (loaded) {
    return loaded;
  }
  return { id: projectId, name: projectName?.trim() || projectId, slug: null };
}
