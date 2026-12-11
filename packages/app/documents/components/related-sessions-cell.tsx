"use client";

import { SessionStatusBadge } from "@repo/app/agents/components/session-status-badges";
import { UNKNOWN_OWNER_LABEL } from "@repo/app/agents/lib/session-timeline-stacks";
import { CommentAvatar } from "@repo/app/shared/components/comment-avatar";
import { formatTimeOfDayOrMonthDay } from "@repo/app/shared/lib/date-utils";
import { CHIP_FOCUS_RING_CLASS } from "@repo/design-system/components/ui/chip";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table-card";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@repo/design-system/components/ui/popover";

export type RelatedSessionsCellItem = {
  id: string;
  label: string;
  ownerName: string | null;
  ownerAvatarUrl: string | null;
  status: string;
  occurredAt: string;
  relationshipLabel: string;
  occurredAtLabel: string;
};

export const RELATED_SESSIONS_EMPTY_TITLE = "No related sessions";

export type RelatedSessionsCellProps = {
  items: readonly RelatedSessionsCellItem[];
  total?: number;
  now?: Date | number;
};

export function RelatedSessionsCell({
  items,
  total,
  now,
}: Readonly<RelatedSessionsCellProps>) {
  if (items.length === 0) {
    return <GridEmptyValue title={RELATED_SESSIONS_EMPTY_TITLE} />;
  }
  const hidden = total === undefined ? 0 : Math.max(0, total - items.length);

  return (
    <ul className="flex flex-wrap items-center gap-x-5 gap-y-2">
      {items.map((item) => (
        <li key={item.id}>
          <RelatedSessionRow item={item} now={now} />
        </li>
      ))}
      {hidden > 0 ? (
        <li className="text-muted-foreground text-xs">
          {`+${hidden} more`}
          <span className="sr-only">
            {` ${relatedSessionNoun(hidden)} not shown`}
          </span>
        </li>
      ) : null}
    </ul>
  );
}

function RelatedSessionRow({
  item,
  now,
}: Readonly<{ item: RelatedSessionsCellItem; now?: Date | number }>) {
  const time = formatTimeOfDayOrMonthDay(item.occurredAt, { now });
  const owner = item.ownerName ?? UNKNOWN_OWNER_LABEL;
  const detail = `by ${owner}, ${item.occurredAtLabel}`;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          className={`flex items-center gap-2 rounded-sm text-left text-sm ${CHIP_FOCUS_RING_CLASS}`}
          type="button"
        >
          <span aria-hidden="true">
            <CommentAvatar
              author={owner}
              authorAvatar={item.ownerAvatarUrl}
              size="xs"
            />
          </span>
          <span className="min-w-0 truncate font-medium">{item.label}</span>
          <span className="text-muted-foreground text-xs">
            {item.relationshipLabel}
          </span>
          <SessionStatusBadge artifactId={item.id} status={item.status} />
          <span aria-hidden="true" className="text-muted-foreground text-xs">
            {time}
          </span>
          <span className="sr-only">{detail}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-auto max-w-xs p-2 text-sm">
        {detail}
      </PopoverContent>
    </Popover>
  );
}

export function relatedSessionNoun(count: number): string {
  return `related session${count === 1 ? "" : "s"}`;
}
