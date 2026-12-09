"use client";

import { COPY_COMMENT_LINK_LABEL } from "@repo/app/shared/components/comments/comment-control-labels";
import { useShareableCommentHref } from "@repo/app/shared/components/comments/use-comment-link-props";
import { useCopyWebLink } from "@repo/app/shared/hooks/use-copy-web-link";
import { Button } from "@repo/design-system/components/ui/button";
import { CHIP_FOCUS_RING_CLASS } from "@repo/design-system/components/ui/chip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/design-system/components/ui/dropdown-menu";
import { cn } from "@repo/design-system/lib/utils";
import { Link } from "@repo/navigation/link";
import { ArrowRight, Ellipsis, LinkIcon } from "lucide-react";
import type { ReactNode } from "react";
import { ActivityEntryRow, ActivityTime } from "./activity-entry";

export function ActivityCommentEntry({
  avatar,
  actor,
  createdAt,
  now,
  body,
  href,
  unavailable = false,
}: Readonly<{
  avatar: ReactNode;
  actor: ReactNode;
  createdAt: Date;
  now?: Date | number;
  body?: string | null;
  href: string;
  unavailable?: boolean;
}>) {
  return (
    <ActivityEntryRow
      actor={actor}
      avatar={avatar}
      below={
        <article
          className={cn(
            "w-full rounded-lg border border-border bg-card",
            ACTIVITY_COMMENT_CARD_WIDTH_CLASS
          )}
        >
          <div className="flex items-start gap-2 py-3 pr-2 pl-4 text-sm">
            <div className="min-w-0 flex-1 pt-1">
              {unavailable ? (
                <p className="text-muted-foreground italic">
                  This comment is no longer available.
                </p>
              ) : (
                <>
                  {body ? (
                    <p className="line-clamp-3 whitespace-pre-line break-words text-foreground leading-6">
                      {body}
                    </p>
                  ) : null}
                  <Link
                    className={cn(
                      "mt-1.5 inline-flex items-center gap-1 rounded-sm text-muted-foreground underline-offset-2 hover:text-foreground hover:underline",
                      CHIP_FOCUS_RING_CLASS
                    )}
                    href={href}
                  >
                    View comment
                    <ArrowRight aria-hidden className="size-3.5" />
                  </Link>
                </>
              )}
            </div>
            {unavailable ? null : <CommentLinkMenu href={href} />}
          </div>
        </article>
      }
      time={<ActivityTime createdAt={createdAt} now={now} />}
    >
      <p className="text-muted-foreground text-sm leading-6">commented</p>
    </ActivityEntryRow>
  );
}

export const ACTIVITY_COMMENT_CARD_WIDTH_CLASS = "max-w-[319px]";

function CommentLinkMenu({ href }: Readonly<{ href: string }>) {
  const shareable = useShareableCommentHref();
  const onCopy = useCopyWebLink(shareable(href));
  if (!onCopy) {
    return null;
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          aria-label="More actions"
          className="size-7 shrink-0 p-0"
          size="icon"
          type="button"
          variant="ghost"
        >
          <Ellipsis aria-hidden className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem
          aria-label={COPY_COMMENT_LINK_LABEL}
          onSelect={onCopy}
        >
          <LinkIcon aria-hidden className="size-3.5" />
          Copy link
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
