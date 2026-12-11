"use client";

import { PersonAvatar } from "@repo/design-system/components/ui/person-avatar";
import { cn } from "@repo/design-system/lib/utils";
import { type CSSProperties, type MouseEvent, useId } from "react";
import { createPortal } from "react-dom";
import { type MentionUser, mentionDisplayName } from "../lib/mentions";

export const MAX_MENTION_SUGGESTIONS = 6;

export type MentionSuggestionListProps = Readonly<{
  suggestions: readonly MentionUser[];
  anchorRect: DOMRect;
  onSelect: (user: MentionUser) => void;
  activeIndex: number;
  onActiveIndexChange: (index: number) => void;
  id?: string;
  matchAnchorWidth?: boolean;
  container?: HTMLElement;
}>;

export function MentionSuggestionList({
  suggestions,
  anchorRect,
  onSelect,
  activeIndex,
  onActiveIndexChange,
  id,
  matchAnchorWidth = true,
  container,
}: MentionSuggestionListProps) {
  const generatedId = useId();
  const listboxId = id ?? generatedId;
  return createPortal(
    <div
      className="z-50 flex max-h-56 flex-col overflow-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
      data-comment-control="true"
      data-testid="mention-suggestions"
      id={listboxId}
      role="listbox"
      style={mentionMenuStyle(anchorRect, matchAnchorWidth)}
    >
      {suggestions.map((user, index) => (
        <button
          aria-selected={index === activeIndex}
          className={cn(ROW_CLASS, index === activeIndex && "bg-accent")}
          data-comment-control="true"
          id={mentionOptionId(listboxId, user.id)}
          key={user.id}
          onMouseDown={(event: MouseEvent<HTMLButtonElement>) => {
            event.preventDefault();
            onSelect(user);
          }}
          onPointerMove={
            index === activeIndex ? undefined : () => onActiveIndexChange(index)
          }
          ref={index === activeIndex ? scrollIntoList : undefined}
          role="option"
          tabIndex={-1}
          type="button"
        >
          <MentionSuggestionRowContent user={user} />
        </button>
      ))}
    </div>,
    container ?? globalThis.document.body
  );
}

function MentionSuggestionRowContent({
  user,
}: Readonly<{ user: MentionUser }>) {
  return (
    <>
      <PersonAvatar
        avatarUrl={user.avatarUrl}
        className="size-5"
        fallbackClassName="text-[9px]"
        imageAlt={mentionDisplayName(user)}
        initials={mentionDisplayName(user).slice(0, 2).toUpperCase()}
        name={mentionDisplayName(user)}
      />
      <span className="truncate">{mentionDisplayName(user)}</span>
      <span className="truncate text-muted-foreground text-xs">
        {user.email}
      </span>
    </>
  );
}

const ROW_CLASS =
  "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm";

const MENTION_MENU_MAX_HEIGHT = 224;

const MENTION_MENU_GAP = 4;

const CARET_MENU_WIDTH = 288;

function mentionMenuStyle(
  rect: DOMRect,
  matchAnchorWidth: boolean
): CSSProperties {
  const spaceBelow = globalThis.innerHeight - rect.bottom;
  const spaceAbove = rect.top;
  const openUp =
    spaceBelow < MENTION_MENU_MAX_HEIGHT && spaceAbove > spaceBelow;
  const available = Math.max(
    0,
    (openUp ? spaceAbove : spaceBelow) - MENTION_MENU_GAP
  );
  const width = matchAnchorWidth ? rect.width : CARET_MENU_WIDTH;
  const rightmostLeft = globalThis.innerWidth - width - MENTION_MENU_GAP;
  const style: CSSProperties = {
    position: "fixed",
    left: Math.max(0, Math.min(rect.left, rightmostLeft)),
    width,
    maxHeight: Math.min(MENTION_MENU_MAX_HEIGHT, available),
  };
  if (openUp) {
    style.bottom = globalThis.innerHeight - rect.top + MENTION_MENU_GAP;
  } else {
    style.top = rect.bottom + MENTION_MENU_GAP;
  }
  return style;
}

function scrollIntoList(row: HTMLButtonElement | null) {
  row?.scrollIntoView({ block: "nearest" });
}

export function mentionOptionId(listboxId: string, userId: string): string {
  return `${listboxId}-option-${userId}`;
}

export function mentionComboboxAria(
  listboxId: string,
  activeUserId: string | undefined
) {
  return {
    role: "combobox",
    "aria-activedescendant": activeUserId
      ? mentionOptionId(listboxId, activeUserId)
      : undefined,
    "aria-autocomplete": "list",
    "aria-controls": listboxId,
    "aria-expanded": true,
  } as const;
}
