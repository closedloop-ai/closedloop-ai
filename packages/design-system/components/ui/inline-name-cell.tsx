"use client";

import { cn } from "@closedloop-ai/design-system/lib/utils";
import { PencilIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { CHIP_FOCUS_RING_CLASS } from "./chip";
import { GridContextualAction } from "./grid-interaction-contract";
import {
  assertInlineEditFailureBehavior,
  type InlineEditFailureBehavior,
} from "./inline-edit-failure-behavior";
import { InlineScalarCell } from "./inline-scalar-cell";

export function InlineNameCell(props: Readonly<InlineNameCellProps>) {
  assertInlineEditFailureBehavior(
    props.retainRejectedDraft,
    props.saveErrorMessage
  );
  const { value, onCommit, label, renderValue, className } = props;
  const [editing, setEditing] = useState(false);
  const [confirmed, setConfirmed] = useState<AcceptedName | null>(null);
  const preventCollapseRef = useRef(false);
  const feedbackOwnerRef = useRef(false);
  const latestDraftRef = useRef(value);
  const latestCommitTokenRef = useRef(0);
  const latestAcceptedTokenRef = useRef(0);
  const shown = confirmed?.source === value ? confirmed.accepted : value;
  feedbackOwnerRef.current = editing && Boolean(props.retainRejectedDraft);

  useEffect(() => {
    if (confirmed && confirmed.source !== value) {
      setConfirmed(null);
    }
  }, [confirmed, value]);
  useEffect(() => {
    feedbackOwnerRef.current = editing && Boolean(props.retainRejectedDraft);
    return () => {
      feedbackOwnerRef.current = false;
    };
  }, [editing, props.retainRejectedDraft]);

  const commit = (next: string) => {
    const trimmed = next.trim();
    latestDraftRef.current = next;
    if (trimmed.length === 0 || trimmed === shown) {
      preventCollapseRef.current = false;
      feedbackOwnerRef.current = false;
      setEditing(false);
      return;
    }
    latestCommitTokenRef.current += 1;
    const commitToken = latestCommitTokenRef.current;
    if (!props.retainRejectedDraft) {
      feedbackOwnerRef.current = false;
      setEditing(false);
      return Promise.resolve(onCommit(trimmed, shown)).then(() => {
        recordAccepted(commitToken, trimmed);
      });
    }
    preventCollapseRef.current = true;
    return Promise.resolve()
      .then(() => onCommit(trimmed, shown, () => feedbackOwnerRef.current))
      .then(
        () => {
          recordAccepted(commitToken, trimmed);
          if (commitToken === latestCommitTokenRef.current) {
            preventCollapseRef.current = false;
            if (latestDraftRef.current.trim() === trimmed) {
              feedbackOwnerRef.current = false;
              setEditing(false);
            }
          }
        },
        (error: unknown) => {
          preventCollapseRef.current = false;
          throw error;
        }
      );
  };

  const recordAccepted = (commitToken: number, accepted: string) => {
    if (commitToken > latestAcceptedTokenRef.current) {
      latestAcceptedTokenRef.current = commitToken;
      setConfirmed({ accepted, source: value });
    }
  };

  if (editing) {
    const editor = props.retainRejectedDraft ? (
      <InlineScalarCell
        className={className}
        label={label}
        onCommit={commit}
        onFailureCleared={() => {
          preventCollapseRef.current = false;
          feedbackOwnerRef.current = false;
          setEditing(false);
        }}
        retainRejectedDraft
        saveErrorMessage={props.saveErrorMessage}
        selectOnMount
        type="text"
        value={shown}
      />
    ) : (
      <InlineScalarCell
        className={className}
        label={label}
        onCommit={commit}
        selectOnMount
        type="text"
        value={shown}
      />
    );
    return (
      <div
        data-inline-editor-open=""
        onBlur={() => {
          if (!preventCollapseRef.current) {
            feedbackOwnerRef.current = false;
            setEditing(false);
          }
        }}
        onChange={(event) => {
          latestDraftRef.current =
            event.currentTarget.querySelector<HTMLInputElement>("input")
              ?.value ?? latestDraftRef.current;
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            preventCollapseRef.current = false;
            feedbackOwnerRef.current = false;
            setEditing(false);
          }
        }}
      >
        {editor}
      </div>
    );
  }

  return (
    <span className="group/inline-name flex min-w-0 items-center">
      <span className={cn("min-w-0", className)}>
        {renderValue ? renderValue(shown) : shown}
      </span>
      <GridContextualAction asChild legacyReveal="inlineName">
        <button
          aria-label={label}
          className={cn(
            "ml-1 flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground",
            CHIP_FOCUS_RING_CLASS
          )}
          data-grid-primary-editor=""
          onClick={() => {
            latestDraftRef.current = shown;
            setEditing(true);
          }}
          type="button"
        >
          <PencilIcon aria-hidden className="size-3.5" />
        </button>
      </GridContextualAction>
    </span>
  );
}

export type InlineNameCellProps = {
  value: string;
  onCommit: (
    next: string,
    expectedValue: string,
    recoverableErrorOwner?: () => boolean
  ) => Promise<unknown> | void;
  label: string;
  renderValue?: (shown: string) => ReactNode;
  className?: string;
} & InlineEditFailureBehavior;

type AcceptedName = {
  accepted: string;
  source: string;
};
