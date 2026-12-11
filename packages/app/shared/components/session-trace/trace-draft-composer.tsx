"use client";

import { TraceCommentKind } from "@repo/api/src/types/comment";
import { Checkbox } from "@repo/design-system/components/ui/checkbox";
import { Label } from "@repo/design-system/components/ui/label";
import { MessageCircleIcon } from "lucide-react";
import { useState } from "react";
import { useCanFlagParsingBug } from "./parsing-bug-flag-provider";
import type { TraceCommentDraft } from "./trace-comments";
import type {
  TraceMentionComposer,
  TraceSelectionDraft,
} from "./trace-contract";

export function TraceDraftComposer({
  draft,
  mentionComposer: MentionComposerSlot,
  onCancel,
  onSubmit,
}: Readonly<{
  draft: TraceSelectionDraft;
  mentionComposer: TraceMentionComposer;
  onCancel: () => void;
  onSubmit: (payload: Omit<TraceCommentDraft, "anchor" | "clientId">) => void;
}>) {
  const [mode, setMode] = useState(draft.mode);
  const canFlagParsingBug = useCanFlagParsingBug();
  const [isParsingBug, setIsParsingBug] = useState(false);
  const parsingBugId = `st-parsing-bug-${draft.anchor.turnId}-${draft.anchor.row}`;
  const style = {
    left: `${draft.position.x}px`,
    top: `${draft.position.y}px`,
  };

  if (mode === "affordance") {
    return (
      <button
        className="st-comment-pop"
        data-comment-control="true"
        onClick={() => setMode("composer")}
        style={style}
        type="button"
      >
        <MessageCircleIcon aria-hidden className="size-3.5" />
        Comment
      </button>
    );
  }

  return (
    <div
      className="st-comment-pop st-comment-compose"
      data-comment-control="true"
      style={style}
    >
      <div className="st-comment-quote">{draft.anchor.selectedText}</div>
      <MentionComposerSlot
        onCancel={onCancel}
        onSubmit={(payload) =>
          onSubmit({
            ...payload,
            ...(canFlagParsingBug && isParsingBug
              ? { kind: TraceCommentKind.ParsingBug }
              : {}),
          })
        }
        placeholder="Comment on this passage..."
        submitLabel="Comment"
      />
      {canFlagParsingBug ? (
        <div className="flex items-center gap-2" data-comment-control="true">
          <Checkbox
            checked={isParsingBug}
            data-comment-control="true"
            id={parsingBugId}
            onCheckedChange={(checked) => setIsParsingBug(checked === true)}
          />
          <Label className="cursor-pointer text-sm" htmlFor={parsingBugId}>
            Flag as parsing/data bug
          </Label>
        </div>
      ) : null}
    </div>
  );
}
