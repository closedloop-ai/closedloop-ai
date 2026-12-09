"use client";

import {
  ARTIFACT_BOARD_CARD_BODY_CLASS,
  ARTIFACT_BOARD_CARD_FRAME_CLASS,
  ARTIFACT_BOARD_CARD_TITLE_CLASS,
  ArtifactBoardCardLead,
  ArtifactBoardCardMeta,
  ArtifactBoardCardTitleText,
} from "@repo/app/shared/components/generic-artifact-surface/artifact-board/artifact-board-card";
import { KanbanCardFrame } from "@repo/design-system/components/ui/layout/kanban-board";
import { cn } from "@repo/design-system/lib/utils";
import type { ReactNode } from "react";

type KanbanArtifactCardField = { id: string; content: ReactNode };

export type KanbanArtifactCardProps = {
  details?: readonly KanbanArtifactCardField[];
  end: readonly KanbanArtifactCardField[];
  slug?: string;
  start: readonly KanbanArtifactCardField[];
  title: string;
  typeIcon: ReactNode;
  typeLabel: string;
  variant: "lane" | "drag-preview";
};

export function KanbanArtifactCard({
  details = [],
  end,
  slug,
  start,
  title,
  typeIcon,
  typeLabel,
  variant,
}: Readonly<KanbanArtifactCardProps>) {
  return (
    <KanbanCardFrame
      className={cn(
        ARTIFACT_BOARD_CARD_FRAME_CLASS,
        variant === "drag-preview" && "cursor-grabbing shadow-lg"
      )}
    >
      <div className={ARTIFACT_BOARD_CARD_BODY_CLASS}>
        <ArtifactBoardCardLead
          slug={slug}
          title={
            <div className={ARTIFACT_BOARD_CARD_TITLE_CLASS}>
              <ArtifactBoardCardTitleText>{title}</ArtifactBoardCardTitleText>
            </div>
          }
          typeIcon={typeIcon}
          typeLabel={typeLabel}
        />
        <ArtifactBoardCardMeta
          details={kanbanArtifactCardCells(details)}
          end={kanbanArtifactCardCells(end)}
          start={kanbanArtifactCardCells(start)}
        />
      </div>
    </KanbanCardFrame>
  );
}

function kanbanArtifactCardCells(fields: readonly KanbanArtifactCardField[]) {
  return fields
    .filter((field) => field.content !== null && field.content !== undefined)
    .map((field) => (
      <div
        className="min-w-0"
        data-artifact-board-field={field.id}
        key={field.id}
      >
        {field.content}
      </div>
    ));
}
