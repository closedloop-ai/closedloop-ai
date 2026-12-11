// biome-ignore-all lint/a11y/useSemanticElements: Draggable board cards contain nested project links.
"use client";

import {
  ARTIFACT_BOARD_CARD_FRAME_CLASS,
  ARTIFACT_BOARD_CARD_TITLE_CLASS,
  ArtifactBoardCardAssignee,
  ArtifactBoardCardDate,
  ArtifactBoardCardLead,
  ArtifactBoardCardMeta,
  ArtifactBoardCardTitleText,
} from "@repo/app/shared/components/generic-artifact-surface/artifact-board/artifact-board-card";
import type { ProductGridTableV2SelectionProps } from "@repo/app/shared/components/product-grid-table-v2";
import { Checkbox } from "@repo/design-system/components/ui/checkbox";
import {
  KANBAN_COLUMN_WIDTH_PX,
  KanbanCardFrame,
} from "@repo/design-system/components/ui/layout/kanban-board";
import { TablePriorityCell } from "@repo/design-system/components/ui/table-cell-semantic-primitives";
import { PINNED_LEAD_TINT_CLASS } from "@repo/design-system/lib/grid-table-pin";
import { cn } from "@repo/design-system/lib/utils";
import { Link } from "@repo/navigation/link";
import { type ReactNode, useState } from "react";
import {
  type ProjectSummaryRow,
  projectCompletionValue,
} from "../lib/project-summary-row";
import {
  canDropProjectIntoGroup,
  canMoveProjectBetweenGroups,
  type ProjectSummaryGroup,
} from "../lib/project-summary-view";
import { ProjectCompletionIcon } from "./projects-table";

export type ProjectBoardProps = {
  readonly dragDisabled?: boolean;
  readonly getRowHref?: (row: ProjectSummaryRow) => string;
  readonly groupBy: string;
  readonly groups: readonly ProjectSummaryGroup[];
  readonly onGroupDrop: (
    row: ProjectSummaryRow,
    group: ProjectSummaryGroup,
    subgroup?: ProjectSummaryGroup
  ) => void;
  readonly rowActions?: (row: ProjectSummaryRow) => ReactNode;
  readonly selection?: Pick<
    ProductGridTableV2SelectionProps<ProjectSummaryRow>,
    "isRowSelected" | "onRowSelectionToggle"
  >;
  readonly secondaryGroupBy: string;
};

export function ProjectBoard({
  dragDisabled = false,
  getRowHref,
  groupBy,
  groups,
  onGroupDrop,
  rowActions,
  selection,
  secondaryGroupBy,
}: ProjectBoardProps) {
  const [dragOverCell, setDragOverCell] = useState<string | null>(null);
  const projects = groups.flatMap((group) => group.items);
  const subgroups = Array.from(
    new Map(
      groups.flatMap((group) =>
        (group.subgroups ?? []).map((subgroup) => [subgroup.key, subgroup])
      )
    ).values()
  );
  const rows = subgroups.length > 0 ? subgroups : [null];

  return (
    <div className="min-h-0 flex-1 overflow-auto px-4">
      <div
        className="grid min-h-full min-w-max gap-3 py-4"
        style={{
          gridTemplateRows:
            subgroups.length > 0
              ? `auto repeat(${subgroups.length}, auto 1fr)`
              : "auto 1fr",
          gridTemplateColumns: `repeat(${Math.max(groups.length, 1)}, ${KANBAN_COLUMN_WIDTH_PX}px)`,
        }}
      >
        {groups.map((group) => (
          <div
            className={cn(
              "sticky top-0 z-10 flex min-h-12 items-center gap-2 rounded-md border-b bg-[var(--grid-table-surface,var(--background))] px-3 py-2 font-semibold text-base",
              PINNED_LEAD_TINT_CLASS,
              "before:rounded-[inherit] before:bg-muted"
            )}
            key={`header-${group.key}`}
          >
            <span>{group.label}</span>
            <span className="text-muted-foreground text-sm">
              {group.items.length}
            </span>
          </div>
        ))}

        {rows.flatMap((subgroup) => {
          const rowHeader = subgroup ? (
            <div
              className="col-span-full flex min-h-10 items-center gap-2 px-2 pt-2 font-semibold text-base"
              key={`row-${subgroup.key}`}
            >
              <span>{subgroup.label}</span>
              <span className="text-muted-foreground text-sm">
                {groups.reduce(
                  (count, group) =>
                    count +
                    (group.subgroups?.find(
                      (candidate) => candidate.key === subgroup.key
                    )?.items.length ?? 0),
                  0
                )}
              </span>
            </div>
          ) : null;
          return [
            rowHeader,
            ...groups.map((group) => {
              const items = subgroup
                ? (group.subgroups?.find(
                    (candidate) => candidate.key === subgroup.key
                  )?.items ?? [])
                : group.items;
              const cellKey = `${group.key}/${subgroup?.key ?? "all"}`;
              const acceptsDrop =
                !dragDisabled &&
                canDropProjectIntoGroup(
                  groupBy,
                  group.key,
                  secondaryGroupBy,
                  subgroup?.key
                );
              return (
                // biome-ignore lint/a11y/noNoninteractiveElementInteractions: Board cells are native drop targets containing linked cards.
                // biome-ignore lint/a11y/noStaticElementInteractions: Board cells are native drop targets containing linked cards.
                <div
                  className={cn(
                    "min-h-44 rounded-md border border-transparent bg-muted/60 p-1.5 transition-colors",
                    dragOverCell === cellKey &&
                      "bg-primary/10 ring-2 ring-primary/30"
                  )}
                  data-project-board-cell={cellKey}
                  key={cellKey}
                  onDragEnter={
                    acceptsDrop ? () => setDragOverCell(cellKey) : undefined
                  }
                  onDragLeave={(event) => {
                    if (
                      !event.currentTarget.contains(event.relatedTarget as Node)
                    ) {
                      setDragOverCell(null);
                    }
                  }}
                  onDragOver={
                    acceptsDrop
                      ? (event) => {
                          event.preventDefault();
                          event.dataTransfer.dropEffect = "move";
                        }
                      : undefined
                  }
                  onDrop={
                    acceptsDrop
                      ? (event) => {
                          event.preventDefault();
                          setDragOverCell(null);
                          const projectId =
                            event.dataTransfer.getData(PROJECT_DRAG_MIME);
                          const project = projects.find(
                            (candidate) => candidate.id === projectId
                          );
                          if (project) {
                            onGroupDrop(project, group, subgroup ?? undefined);
                          }
                        }
                      : undefined
                  }
                >
                  {items.map((project) => (
                    <ProjectBoardCard
                      dragDisabled={
                        dragDisabled ||
                        !canMoveProjectBetweenGroups(
                          project,
                          groupBy,
                          secondaryGroupBy
                        )
                      }
                      getRowHref={getRowHref}
                      groupBy={groupBy}
                      key={project.id}
                      project={project}
                      rowActions={rowActions}
                      secondaryGroupBy={secondaryGroupBy}
                      selection={selection}
                    />
                  ))}
                </div>
              );
            }),
          ];
        })}
      </div>
    </div>
  );
}

export const PROJECT_DRAG_MIME = "text/project-id";

function ProjectBoardCard({
  dragDisabled,
  getRowHref,
  groupBy,
  project,
  rowActions,
  selection,
  secondaryGroupBy,
}: {
  dragDisabled: boolean;
  getRowHref?: (row: ProjectSummaryRow) => string;
  groupBy: string;
  project: ProjectSummaryRow;
  rowActions?: (row: ProjectSummaryRow) => ReactNode;
  selection?: Pick<
    ProductGridTableV2SelectionProps<ProjectSummaryRow>,
    "isRowSelected" | "onRowSelectionToggle"
  >;
  secondaryGroupBy: string;
}) {
  const ownerGrouped = groupBy === "owner" || secondaryGroupBy === "owner";
  const priorityGrouped =
    groupBy === "priority" || secondaryGroupBy === "priority";
  const completion = projectCompletionValue(project);
  const href = getRowHref?.(project);
  const selected = selection?.isRowSelected?.(project) === true;
  const body = (
    <div className="flex flex-col gap-3">
      <ArtifactBoardCardLead
        slug={project.code ?? "Project"}
        title={
          <div className={ARTIFACT_BOARD_CARD_TITLE_CLASS}>
            <ArtifactBoardCardTitleText>
              {project.name}
            </ArtifactBoardCardTitleText>
          </div>
        }
        typeIcon={<ProjectCompletionIcon row={project} />}
        typeLabel="Project"
      />
      <ArtifactBoardCardMeta
        end={
          priorityGrouped || !project.priority ? null : (
            <TablePriorityCell priority={project.priority} />
          )
        }
        start={[
          ownerGrouped ? null : (
            <ArtifactBoardCardAssignee
              emptyLabel="No owner"
              key="owner"
              person={project.owner}
            />
          ),
          <ArtifactBoardCardDate
            key="updated"
            value={
              project.updatedAtMs === null
                ? project.updatedLabel
                : new Date(project.updatedAtMs)
            }
          />,
          <span className="tabular-nums" key="completion">
            {completion === null ? "—" : `${Math.round(completion)}%`}
          </span>,
        ]}
      />
    </div>
  );

  return (
    <KanbanCardFrame
      className={cn(
        ARTIFACT_BOARD_CARD_FRAME_CLASS,
        "mb-1.5 shadow-none",
        selected && "bg-primary/10",
        !dragDisabled && "cursor-grab active:cursor-grabbing"
      )}
    >
      {selection?.onRowSelectionToggle ? (
        <Checkbox
          aria-label={selected ? "Deselect row" : "Select row"}
          checked={selected}
          className="mb-2"
          onCheckedChange={() => selection.onRowSelectionToggle?.(project)}
        />
      ) : null}
      {/* biome-ignore lint/a11y/noNoninteractiveElementInteractions: Native drag is attached to the card wrapper while navigation remains a semantic link. */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: Native drag is attached to the card wrapper while navigation remains a semantic link. */}
      <div
        draggable={!dragDisabled}
        onDragStart={
          dragDisabled
            ? undefined
            : (event) => {
                event.dataTransfer.setData(PROJECT_DRAG_MIME, project.id);
                event.dataTransfer.effectAllowed = "move";
              }
        }
      >
        {href ? (
          <Link className="block" href={href}>
            {body}
          </Link>
        ) : (
          <div className="block">{body}</div>
        )}
      </div>
      {rowActions ? (
        <div className="mt-2 flex justify-end">{rowActions(project)}</div>
      ) : null}
    </KanbanCardFrame>
  );
}
