"use client";

import { UnassignedAvatar } from "@repo/app/shared/components/assignee-avatar";
import {
  ensureDate,
  formatDateTime,
  formatMonthDay,
} from "@repo/app/shared/lib/date-utils";
import { Button } from "@repo/design-system/components/ui/button";
import { KanbanCardFrame } from "@repo/design-system/components/ui/layout/kanban-board";
import { PersonAvatar } from "@repo/design-system/components/ui/person-avatar";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/design-system/components/ui/tooltip";
import { cn } from "@repo/design-system/lib/utils";
import {
  Children,
  type ComponentProps,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import {
  type ArtifactBoardFieldDefinition,
  ArtifactBoardFieldSlot,
  type ArtifactBoardItem,
  type ArtifactBoardRenderers,
  ArtifactBoardSelectionIntent,
  artifactBoardFieldFallback,
} from "./artifact-board-model";

export type ArtifactBoardCardProps = ArtifactBoardRenderers & {
  fields: readonly ArtifactBoardFieldDefinition[];
  item: ArtifactBoardItem;
  onMove: Parameters<NonNullable<ArtifactBoardRenderers["renderActions"]>>[1];
  onOpen: (item: ArtifactBoardItem) => void;
  onSelect: (
    item: ArtifactBoardItem,
    intent: ArtifactBoardSelectionIntent
  ) => void;
  positionInSet?: number;
  selected: boolean;
  setSize?: number;
};

export function ArtifactBoardCard({
  fields,
  item,
  onMove,
  onOpen,
  onSelect,
  positionInSet,
  renderActions,
  renderField,
  renderTitle,
  renderTypeIcon,
  selected,
  setSize,
}: Readonly<ArtifactBoardCardProps>) {
  const slotCells = (slot: ArtifactBoardFieldSlot) =>
    artifactBoardFieldCells(
      fields.filter((field) => field.slot === slot),
      item,
      renderField
    );
  const handleSelect = (event: MouseEvent<HTMLElement>) => {
    if (
      isArtifactBoardInteractiveTarget(
        event.target,
        event.currentTarget.ownerDocument
      )
    ) {
      return;
    }
    let intent: ArtifactBoardSelectionIntent =
      ArtifactBoardSelectionIntent.Replace;
    if (event.shiftKey) {
      intent = ArtifactBoardSelectionIntent.Range;
    } else if (event.metaKey || event.ctrlKey) {
      intent = ArtifactBoardSelectionIntent.Toggle;
    }
    onSelect(item, intent);
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (
      isArtifactBoardInteractiveTarget(
        event.target,
        event.currentTarget.ownerDocument
      )
    ) {
      if (event.key === "Enter" || event.key === " ") {
        event.stopPropagation();
      }
      return;
    }
    if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      onSelect(item, ArtifactBoardSelectionIntent.Replace);
    }
  };
  return (
    <KanbanCardFrame
      active={selected}
      className={ARTIFACT_BOARD_CARD_FRAME_CLASS}
    >
      {/* biome-ignore lint/a11y/noNoninteractiveElementInteractions: PRD-724 keeps the card group selectable while its nested title and actions retain their own controls. */}
      <fieldset
        aria-label={`${item.slug} ${item.title}${selected ? ", selected" : ""}`}
        className="m-0 min-w-0 cursor-pointer border-0 p-0 outline-none"
        data-artifact-board-card={item.id}
        data-position-in-set={positionInSet}
        data-set-size={setSize}
        onClick={handleSelect}
        onKeyDown={handleKeyDown}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: PRD-724 card selection is keyboard-accessible without nesting its own controls in a button.
        tabIndex={0}
      >
        <div className={ARTIFACT_BOARD_CARD_BODY_CLASS}>
          <ArtifactBoardCardLead
            actions={
              renderActions ? (
                <div
                  className="opacity-0 transition-opacity group-focus-within/artifact-card:opacity-100 group-hover/artifact-card:opacity-100"
                  data-artifact-board-interactive
                >
                  {renderActions(item, onMove)}
                </div>
              ) : null
            }
            slug={item.slug}
            title={
              renderTitle ? (
                <div
                  className={ARTIFACT_BOARD_CARD_TITLE_CLASS}
                  data-artifact-board-interactive
                >
                  {renderTitle(item, () => onOpen(item))}
                </div>
              ) : (
                <ArtifactBoardCardTitleButton
                  data-artifact-board-interactive
                  onClick={() => onOpen(item)}
                >
                  {item.title}
                </ArtifactBoardCardTitleButton>
              )
            }
            typeIcon={renderTypeIcon?.(item)}
            typeLabel={item.typeLabel}
          />
          <ArtifactBoardCardMeta
            details={slotCells(ArtifactBoardFieldSlot.Detail)}
            end={slotCells(ArtifactBoardFieldSlot.End)}
            start={slotCells(ArtifactBoardFieldSlot.Start)}
          />
        </div>
      </fieldset>
    </KanbanCardFrame>
  );
}

function artifactBoardFieldCells(
  fields: readonly ArtifactBoardFieldDefinition[],
  item: ArtifactBoardItem,
  renderField?: ArtifactBoardRenderers["renderField"]
): ReactNode[] {
  return fields.map((field) => {
    const content = renderField
      ? renderField(item, field)
      : artifactBoardFieldFallback(item.fieldValues[field.id] ?? null);
    if (content === null || content === undefined || content === "") {
      return null;
    }
    return (
      <div
        className="min-w-0"
        data-artifact-board-field={field.id}
        data-artifact-board-field-label={field.label}
        data-artifact-board-interactive
        key={field.id}
      >
        {content}
      </div>
    );
  });
}

function isArtifactBoardInteractiveTarget(
  target: EventTarget | null,
  ownerDocument: Document
) {
  const HTMLElementConstructor = ownerDocument.defaultView?.HTMLElement;
  return Boolean(
    HTMLElementConstructor &&
      target instanceof HTMLElementConstructor &&
      target.closest("[data-artifact-board-interactive]") !== null
  );
}

export function ArtifactBoardCardTitleButton({
  children,
  ...props
}: Omit<ComponentProps<typeof Button>, "className" | "variant">) {
  return (
    <Button
      className={cn(
        "h-auto min-h-0 w-full min-w-0 justify-start whitespace-normal p-0 text-left hover:no-underline",
        ARTIFACT_BOARD_CARD_TITLE_CLASS
      )}
      variant="link"
      {...props}
    >
      <ArtifactBoardCardTitleText>{children}</ArtifactBoardCardTitleText>
    </Button>
  );
}

export function ArtifactBoardCardTitleText({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <span className={ARTIFACT_BOARD_CARD_TITLE_TEXT_CLASS}>{children}</span>
  );
}

export const ARTIFACT_BOARD_CARD_TITLE_TEXT_CLASS =
  "line-clamp-3 min-w-0 wrap-anywhere";

export const ARTIFACT_BOARD_CARD_TITLE_CLASS =
  "font-medium text-base leading-5 text-foreground";

export const ARTIFACT_BOARD_LANE_WIDTH_CLASS = "w-80 min-w-80";
export const ARTIFACT_BOARD_STACKING_LANE_WIDTH_CLASS =
  "w-full sm:w-80 sm:min-w-80 sm:h-full";
export const ARTIFACT_BOARD_STACKING_SCROLL_AREA_CLASS =
  "sm:[&>[data-slot=scroll-area-viewport]>div]:h-full sm:[&>[data-slot=scroll-area-viewport]>div]:!block";
export const ARTIFACT_BOARD_STACKING_CONTENT_CLASS = "sm:h-full";

export const ARTIFACT_BOARD_CARD_FRAME_CLASS = cn(
  "group/artifact-card min-h-34 px-3 py-3 duration-100 ease-[cubic-bezier(0.05,0.4,0.2,1)]",
  "focus-within:border-primary/35 hover:border-foreground/20 hover:bg-muted/30"
);

export const ARTIFACT_BOARD_CARD_BODY_CLASS =
  "flex min-h-28 min-w-0 flex-col gap-3";

const ARTIFACT_BOARD_CARD_ROW_CELL_CLASS = "*:flex *:h-6 *:items-center";

export function ArtifactBoardCardLead({
  actions,
  slug,
  title,
  typeIcon,
  typeLabel,
}: Readonly<{
  actions?: ReactNode;
  slug?: string;
  title: ReactNode;
  typeIcon?: ReactNode;
  typeLabel: string;
}>) {
  return (
    <div className="flex items-start gap-2">
      {typeIcon ? (
        <div
          aria-label={typeLabel}
          className="mt-0.5 shrink-0 text-muted-foreground"
          data-artifact-board-field="type"
          data-artifact-board-interactive
          role="img"
        >
          {typeIcon}
        </div>
      ) : null}
      <div className="min-w-0 flex-1">
        {slug ? (
          <div className="text-muted-foreground text-xs">{slug}</div>
        ) : null}
        {title}
      </div>
      {actions}
    </div>
  );
}

export function ArtifactBoardCardMeta({
  details,
  end,
  start,
}: Readonly<{ details?: ReactNode; end: ReactNode; start: ReactNode }>) {
  const hasDetails = Children.toArray(details).length > 0;
  const hasStart = Children.toArray(start).length > 0;
  const hasEnd = Children.toArray(end).length > 0;
  if (!(hasDetails || hasStart || hasEnd)) {
    return null;
  }
  return (
    <div className="mt-auto flex min-w-0 flex-col gap-2 text-muted-foreground text-xs">
      {hasDetails ? (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          {details}
        </div>
      ) : null}
      {hasStart || hasEnd ? (
        <div className="flex min-w-0 items-end gap-3">
          <div
            className={cn(
              "flex min-w-0 items-end gap-2 *:shrink-0 [&>*:last-child]:shrink",
              ARTIFACT_BOARD_CARD_ROW_CELL_CLASS
            )}
          >
            {start}
          </div>
          {hasEnd ? (
            <div
              className={cn(
                "ml-auto flex shrink-0 items-end gap-2",
                ARTIFACT_BOARD_CARD_ROW_CELL_CLASS
              )}
            >
              {end}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function ArtifactBoardCardAssignee({
  emptyLabel,
  person,
}: Readonly<{
  emptyLabel?: string;
  person: { avatarUrl?: string | null; initials?: string; name: string } | null;
}>) {
  if (!person) {
    return <UnassignedAvatar label={emptyLabel} />;
  }
  return (
    <PersonAvatar
      ariaLabel={person.name}
      avatarUrl={person.avatarUrl}
      initials={person.initials}
      name={person.name}
      role="img"
      size="xs"
    />
  );
}

export function ArtifactBoardCardDate({
  now,
  value,
}: Readonly<{
  now?: Date | number;
  value: Date | string | null | undefined;
}>) {
  const date = ensureDate(value);
  if (!date || Number.isNaN(date.getTime())) {
    return value ? <span className="truncate">{String(value)}</span> : null;
  }
  const exact = formatDateTime(date);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <time className="truncate tabular-nums" dateTime={date.toISOString()}>
          <span aria-hidden="true">{formatMonthDay(date, { now })}</span>
          <span className="sr-only">{exact}</span>
        </time>
      </TooltipTrigger>
      <TooltipContent>{exact}</TooltipContent>
    </Tooltip>
  );
}
