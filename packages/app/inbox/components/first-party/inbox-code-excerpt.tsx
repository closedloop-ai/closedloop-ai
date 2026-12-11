"use client";

import { ThreadSource } from "@repo/api/src/types/comment";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import { CommentCodeExcerptStatus } from "@repo/api/src/types/comment-code-excerpt";
import type { CommentThreadDto } from "@repo/api/src/types/comment-thread-dto";
import { cn } from "@repo/design-system/lib/utils";
import { ExternalSyncIndicator } from "../../../shared/components/comments/external-sync-indicator";
import { useCommentCodeExcerpt } from "../../hooks/use-comment-code-excerpt";

export function InboxCodeExcerpt({ thread }: { thread: CommentThreadDto }) {
  const anchor = thread.anchor;
  const onCode =
    thread.source === ThreadSource.Github &&
    anchor?.kind === CommentAnchorKind.Code;
  const excerpt = useCommentCodeExcerpt(thread.id, onCode);
  if (!(onCode && anchor?.kind === CommentAnchorKind.Code)) {
    return null;
  }
  const found =
    excerpt.data?.status === CommentCodeExcerptStatus.Found
      ? excerpt.data
      : null;
  return (
    <section
      className="space-y-2 border-b px-4 py-3"
      data-testid="inbox-code-excerpt"
    >
      <div className="flex min-w-0 items-center justify-between gap-3">
        <span className="min-w-0 truncate font-mono text-muted-foreground text-xs">
          {anchor.path}
          {anchor.endLine === null ? "" : `:${lineRange(found, anchor)}`}
        </span>
        <ExternalSyncIndicator
          relationship={{
            href: thread.provider.linkOut ?? undefined,
            label: "GitHub",
            provider: "github",
          }}
        />
      </div>
      {found ? (
        <pre className="overflow-x-auto rounded-md border bg-muted/40 py-1 font-mono text-xs leading-5">
          {found.lines.map((line) => (
            <div
              className={cn(
                "flex gap-3 px-3",
                line.commented && "bg-primary/10"
              )}
              data-commented={line.commented ? "true" : undefined}
              key={line.number}
            >
              <span className="w-8 shrink-0 select-none text-right text-muted-foreground">
                {line.number}
              </span>
              <code className="whitespace-pre">{line.text}</code>
            </div>
          ))}
        </pre>
      ) : null}
    </section>
  );
}

function lineRange(
  found: { startLine: number; endLine: number } | null,
  anchor: { startLine?: number; endLine: number | null }
): string {
  const start = found?.startLine ?? anchor.startLine ?? anchor.endLine;
  const end = found?.endLine ?? anchor.endLine;
  return start === end || start === undefined ? `${end}` : `${start}-${end}`;
}
