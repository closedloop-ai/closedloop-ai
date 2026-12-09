"use client";

import type { TraceCommentMentions } from "@repo/api/src/types/comment";
import type { MentionRange } from "@repo/api/src/types/comment-mention-range";
import { CommentComposer } from "@repo/design-system/components/ui/comment-composer";
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import type { CommentsPaneDraft } from "./comments-pane-model";

export type CommentsPaneComposerSubmission = {
  body: string;
  mentions?: TraceCommentMentions;
  mentionRanges?: MentionRange[];
};

export type CommentsPaneComposerRenderProps = {
  afterField?: ReactNode;
  ariaLabel: string;
  disabled?: boolean;
  helperText?: ReactNode;
  initialMentions?: TraceCommentMentions;
  initialMentionRanges?: readonly MentionRange[];
  isPending: boolean;
  leadingActions?: ReactNode;
  minHeightClassName: string;
  onCancel?: () => void;
  onSubmit: (submission: {
    body: string;
    mentions: TraceCommentMentions;
    mentionRanges?: MentionRange[];
  }) => void;
  onValueChange: (
    body: string,
    mentions?: TraceCommentMentions,
    mentionRanges?: MentionRange[]
  ) => void;
  placeholder?: string;
  submitLabel?: string;
  value: string;
};

export type CommentsPaneRenderComposer = (
  props: CommentsPaneComposerRenderProps
) => ReactNode;

export function CommentsPaneComposer({
  renderComposer,
  onSubmit,
  ...props
}: Readonly<
  Omit<CommentsPaneComposerRenderProps, "onSubmit"> & {
    onSubmit: (submission: CommentsPaneComposerSubmission) => void;
    renderComposer?: CommentsPaneRenderComposer;
  }
>) {
  if (renderComposer) {
    return renderComposer({ ...props, onSubmit });
  }
  return (
    <CommentComposer
      afterField={props.afterField}
      ariaLabel={props.ariaLabel}
      disabled={props.disabled}
      helperText={props.helperText}
      isPending={props.isPending}
      leadingActions={props.leadingActions}
      minHeightClassName={props.minHeightClassName}
      onCancel={props.onCancel}
      onSubmit={(body) => onSubmit({ body })}
      onValueChange={props.onValueChange}
      placeholder={props.placeholder}
      submitLabel={props.submitLabel}
      value={props.value}
    />
  );
}

export function CommentsPaneScopedComposer({
  afterField,
  ariaLabel,
  className,
  draft,
  draftKey,
  initialMentions,
  initialMentionRanges,
  isPending,
  leadingActions,
  onCancel,
  onDraftChange,
  onSubmit,
  placeholder,
  renderComposer,
  submitLabel,
  value,
}: Readonly<{
  afterField?: ReactNode;
  ariaLabel: string;
  className?: string;
  draft: CommentsPaneDraft | undefined;
  draftKey: string;
  initialMentions?: TraceCommentMentions;
  initialMentionRanges?: readonly MentionRange[];
  isPending: boolean;
  leadingActions?: ReactNode;
  onCancel: () => void;
  onDraftChange: (key: string, draft: CommentsPaneDraft | null) => void;
  onSubmit: (submission: CommentsPaneComposerSubmission) => void;
  placeholder: string;
  renderComposer?: CommentsPaneRenderComposer;
  submitLabel: string;
  value: string;
}>) {
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    }
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape from the composer's own textarea bubbles here; the wrapper takes no input itself.
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: same delegation; the textarea inside is the interactive element.
    <div className={className} data-comment-control onKeyDown={onKeyDown}>
      <CommentsPaneComposer
        afterField={afterField}
        ariaLabel={ariaLabel}
        initialMentionRanges={
          draft?.mentions ? draft.mentionRanges : initialMentionRanges
        }
        initialMentions={draft?.mentions ?? initialMentions}
        isPending={isPending}
        leadingActions={leadingActions}
        minHeightClassName="min-h-16 max-h-48"
        onCancel={onCancel}
        onSubmit={onSubmit}
        onValueChange={(body, mentions, mentionRanges) =>
          onDraftChange(draftKey, {
            ...draft,
            body,
            ...(mentions ? { mentions } : {}),
            ...(mentionRanges ? { mentionRanges } : {}),
          })
        }
        placeholder={placeholder}
        renderComposer={renderComposer}
        submitLabel={submitLabel}
        value={value}
      />
    </div>
  );
}
