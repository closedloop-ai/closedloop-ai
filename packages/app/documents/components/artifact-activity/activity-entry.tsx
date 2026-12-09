"use client";

import {
  formatDate,
  formatDateTimeOrFallback,
  formatMonthDayTime,
  formatTime,
} from "@repo/app/shared/lib/date-utils";
import { CHIP_FOCUS_RING_CLASS } from "@repo/design-system/components/ui/chip";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/design-system/components/ui/tooltip";
import { cn } from "@repo/design-system/lib/utils";
import type { ReactNode } from "react";

export function ActivityEntry({
  avatar,
  actor,
  badge,
  children,
  suffix,
  createdAt,
  now,
  detail,
  attachments,
  className,
}: Readonly<{
  avatar: ReactNode;
  actor: ReactNode;
  badge?: ReactNode;
  children: ReactNode;
  suffix?: string;
  createdAt: Date;
  now?: Date | number;
  detail?: ReactNode;
  attachments?: ReactNode;
  className?: string;
}>) {
  return (
    <ActivityEntryRow
      actor={
        <>
          {actor}
          {badge ? <> {badge}</> : null}
        </>
      }
      avatar={avatar}
      below={
        detail || attachments ? (
          <>
            {detail ? <div>{detail}</div> : null}
            {attachments ? <div className="mt-1">{attachments}</div> : null}
          </>
        ) : undefined
      }
      className={className}
      time={<ActivityTime createdAt={createdAt} now={now} />}
    >
      <p className="text-muted-foreground text-sm leading-6">
        {children}
        {suffix ? (
          <>
            {" "}
            <span className="whitespace-nowrap">· {suffix}</span>
          </>
        ) : null}
      </p>
    </ActivityEntryRow>
  );
}

export function ActivityEntryRow({
  avatar,
  actor,
  time,
  children,
  below,
  className,
}: Readonly<{
  avatar: ReactNode;
  actor: ReactNode;
  time: ReactNode;
  children: ReactNode;
  below?: ReactNode;
  className?: string;
}>) {
  return (
    <div
      className={cn(
        "grid grid-cols-[24px_minmax(0,1fr)_max-content] gap-x-3 py-3 text-sm leading-6",
        "sm:grid-cols-[24px_minmax(0,11rem)_minmax(0,max-content)_max-content]",
        className
      )}
    >
      <ActivityEntryAvatarColumn>{avatar}</ActivityEntryAvatarColumn>
      <div className="col-start-2 row-start-1 min-w-0 truncate font-medium text-foreground">
        {actor}
      </div>{" "}
      <div className="col-span-2 col-start-2 row-start-2 min-w-0 sm:col-span-1 sm:col-start-3 sm:row-start-1">
        {children}
      </div>{" "}
      <div className="col-start-3 row-start-1 whitespace-nowrap text-muted-foreground tabular-nums sm:col-start-4 sm:pl-2">
        {time}
      </div>
      {below ? (
        <div className="col-span-2 col-start-2 row-start-3 mt-2 min-w-0 sm:col-start-3 sm:row-start-2">
          {below}
        </div>
      ) : null}
    </div>
  );
}

function ActivityEntryAvatarColumn({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <div
      className={cn(
        "relative col-start-1 row-span-3 row-start-1 -my-3 sm:row-span-2",
        "before:absolute before:top-0 before:left-[11px] before:h-3 before:w-0.5 before:bg-zinc-100 group-first/entry:before:hidden dark:before:bg-zinc-800",
        "after:absolute after:top-9 after:bottom-0 after:left-[11px] after:w-0.5 after:bg-zinc-100 group-last/entry:after:hidden dark:after:bg-zinc-800"
      )}
    >
      <div className="absolute top-3 left-0 z-10 flex size-6">{children}</div>
    </div>
  );
}

export function ActivityTime({
  createdAt,
  now,
}: Readonly<{ createdAt: Date; now?: Date | number }>) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <time
          className={cn("whitespace-nowrap rounded-sm", CHIP_FOCUS_RING_CLASS)}
          dateTime={toIsoOrUndefined(createdAt)}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: the full timestamp lives in a tooltip, which keyboard users reach by focusing the time
          tabIndex={0}
        >
          <ActivityDateTime label={formatActivityTime(createdAt, now)} />
        </time>
      </TooltipTrigger>
      <TooltipContent>{formatDateTimeOrFallback(createdAt)}</TooltipContent>
    </Tooltip>
  );
}

function ActivityDateTime({ label }: Readonly<{ label: string }>) {
  const split = label.lastIndexOf(", ");
  if (split < 0) {
    return <>{label}</>;
  }
  return (
    <>
      <span className="font-semibold text-foreground">
        {label.slice(0, split)}
      </span>
      , {label.slice(split + 2)}
    </>
  );
}

export function formatActivityTime(
  createdAt: Date,
  now: Date | number = Date.now()
): string {
  if (Number.isNaN(createdAt.getTime())) {
    return formatDateTimeOrFallback(createdAt);
  }
  const sameYear = createdAt.getFullYear() === new Date(now).getFullYear();
  return sameYear
    ? formatMonthDayTime(createdAt, { hour12: false })
    : `${formatDate(createdAt)}, ${formatTime(createdAt, { hour12: false })}`;
}

function toIsoOrUndefined(date: Date): string | undefined {
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}
