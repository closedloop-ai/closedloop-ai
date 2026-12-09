"use client";

import { TraceCommentKind } from "@repo/api/src/types/comment";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import { Checkbox } from "@repo/design-system/components/ui/checkbox";
import { Label } from "@repo/design-system/components/ui/label";
import { MessageSquareIcon } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { mentionRangesField } from "../../lib/mentions";
import { useComposerAttachments } from "./comments-pane-attachments";
import { CommentsPaneComposer } from "./comments-pane-composer";
import type { CommentsPaneContentProps } from "./comments-pane-contract";
import {
  canCreateThread,
  NEW_THREAD_DRAFT_KEY,
  TRACE_COMMENT_SELECTION_GUIDANCE,
} from "./comments-pane-model";
import type { SubmitWrite } from "./use-pending-submissions";

export function NewThreadComposer({
  capabilities,
  composerPlaceholder,
  composerTarget,
  creationWithheld,
  disabled,
  drafts,
  focusKey,
  isPending,
  onCancelTarget,
  onCreateThread,
  onDraftChange,
  renderComposer,
  submit,
}: Readonly<
  Pick<
    CommentsPaneContentProps,
    | "capabilities"
    | "composerPlaceholder"
    | "composerTarget"
    | "creationWithheld"
    | "drafts"
    | "onCreateThread"
    | "onDraftChange"
    | "renderComposer"
  > & {
    disabled: boolean;
    focusKey?: string | null;
    isPending: (key: string) => boolean;
    onCancelTarget?: () => void;
    submit: SubmitWrite;
  }
>) {
  const files = useComposerAttachments(capabilities.attach);
  const containerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusKey) {
      containerRef.current?.querySelector("textarea")?.focus();
    }
  }, [focusKey]);
  if (creationWithheld || !(capabilities.createThread && onCreateThread)) {
    return null;
  }
  if (!canCreateThread(capabilities, composerTarget)) {
    return capabilities.anchorKinds.includes(CommentAnchorKind.Trace) ? (
      <div className="flex shrink-0 items-start gap-2 border-t p-3 text-muted-foreground text-xs">
        <MessageSquareIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
        <p>{TRACE_COMMENT_SELECTION_GUIDANCE}</p>
      </div>
    ) : null;
  }
  const draft = drafts[NEW_THREAD_DRAFT_KEY];
  const canFlagParsingBug = capabilities.commentKinds.includes(
    TraceCommentKind.ParsingBug
  );
  const flagged = draft?.kind === TraceCommentKind.ParsingBug;
  const cancelTarget = onCancelTarget
    ? () => {
        onDraftChange(NEW_THREAD_DRAFT_KEY, null);
        files.clear();
        onCancelTarget();
      }
    : undefined;
  return (
    <div className="shrink-0 border-t p-3" ref={containerRef}>
      <CommentsPaneComposer
        afterField={files.staged}
        ariaLabel={
          composerTarget.label
            ? `Comment on ${composerTarget.label}`
            : NEW_THREAD_COMPOSER_LABEL
        }
        disabled={disabled}
        helperText={
          composerTarget.label ? (
            <p className="truncate text-muted-foreground text-xs">
              Commenting on {composerTarget.label}
            </p>
          ) : null
        }
        initialMentionRanges={draft?.mentionRanges}
        initialMentions={draft?.mentions}
        isPending={isPending(NEW_THREAD_DRAFT_KEY)}
        leadingActions={
          canFlagParsingBug || files.control ? (
            <>
              {files.control}
              {canFlagParsingBug ? (
                <ParsingBugFlag
                  checked={flagged}
                  onCheckedChange={(checked) =>
                    onDraftChange(NEW_THREAD_DRAFT_KEY, {
                      ...draft,
                      body: draft?.body ?? "",
                      kind: checked
                        ? TraceCommentKind.ParsingBug
                        : TraceCommentKind.Comment,
                    })
                  }
                />
              ) : null}
            </>
          ) : null
        }
        minHeightClassName="min-h-20 max-h-60"
        onCancel={cancelTarget}
        onSubmit={({ body, mentions, mentionRanges }) =>
          submit(NEW_THREAD_DRAFT_KEY, async () => {
            const attachments = files.files;
            await onCreateThread({
              anchor: composerTarget.anchor,
              body,
              ...(canFlagParsingBug && flagged
                ? { kind: TraceCommentKind.ParsingBug }
                : {}),
              ...(mentions ? { mentions } : {}),
              ...mentionRangesField(mentionRanges),
              ...(attachments.length > 0 ? { attachments } : {}),
            });
            files.clear(attachments);
          })
        }
        onValueChange={(body, mentions, mentionRanges) =>
          onDraftChange(NEW_THREAD_DRAFT_KEY, {
            ...draft,
            body,
            ...(mentions ? { mentions } : {}),
            ...(mentionRanges ? { mentionRanges } : {}),
          })
        }
        placeholder={composerPlaceholder}
        renderComposer={renderComposer}
        value={draft?.body ?? ""}
      />
    </div>
  );
}

function ParsingBugFlag({
  checked,
  onCheckedChange,
}: Readonly<{
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}>) {
  const id = useId();
  return (
    <div className="flex items-center gap-2" data-comment-control>
      <Checkbox
        checked={checked}
        id={id}
        onCheckedChange={(next) => onCheckedChange(next === true)}
      />
      <Label className="cursor-pointer text-sm" htmlFor={id}>
        Flag as parsing/data bug
      </Label>
    </div>
  );
}

export const NEW_THREAD_COMPOSER_LABEL = "Add a comment";
