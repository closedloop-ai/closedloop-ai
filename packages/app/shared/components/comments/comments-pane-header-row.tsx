import { CommentThreadHeader } from "@repo/design-system/components/ui/comment-thread";
import { cn } from "@repo/design-system/lib/utils";
import type { ReactNode } from "react";

export const CommentAuthorInset = {
  Root: { gap: "gap-2 sm:gap-3", body: "pl-9 sm:pl-10" },
  Reply: { gap: "gap-2.5", body: "pl-8.5" },
} as const;
export type CommentAuthorInset =
  (typeof CommentAuthorInset)[keyof typeof CommentAuthorInset];

export const COMMENT_ACTIONS_CLASS =
  "-my-1.5 ml-auto flex shrink-0 items-center gap-0.5";

export function CommentHeaderRow({
  actions,
  author,
  avatar,
  inset,
  metadata,
}: Readonly<{
  actions: ReactNode;
  author: ReactNode;
  avatar: ReactNode;
  inset: CommentAuthorInset;
  metadata: ReactNode;
}>) {
  return (
    <div className="flex min-w-0 flex-wrap-reverse items-end gap-x-2 gap-y-1.5">
      <div
        className={cn("flex min-w-0 flex-1 basis-32 items-center", inset.gap)}
      >
        {avatar}
        <CommentThreadHeader
          author={author}
          className="min-w-0 flex-1"
          metadata={metadata}
        />
      </div>
      {actions}
    </div>
  );
}
