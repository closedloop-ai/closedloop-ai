"use client";

import type { AgentComponentInvocationAnchor } from "@repo/api/src/types/agent-component-invocation";
import type { TurnItem } from "@repo/api/src/types/agent-session";
import { memo } from "react";
import { containsHarnessTag } from "./trace-harness-tag-parse";
import { renderTraceEventContent } from "./trace-harness-tags";
import { TraceMarkBullet } from "./trace-mark-bullet";
import {
  formatTraceTimestamp,
  invocationAnchorTarget,
} from "./trace-row-utils";

export type TraceEventGroup = {
  kind: "event";
  item: Extract<TurnItem, { type: "event" }>;
  row: number;
};

export const TraceEventRow = memo(function TraceEventRow({
  active,
  group,
  invocationAnchor,
  onJump,
}: Readonly<{
  active?: boolean;
  group: TraceEventGroup;
  invocationAnchor?: AgentComponentInvocationAnchor | null;
  onJump?: (row: number) => void;
}>) {
  const hasTag = containsHarnessTag(group.item.text);
  const clickable = Boolean(onJump) && !hasTag;
  const anchorTarget = invocationAnchorTarget(
    group.item.transcriptIdentity,
    invocationAnchor
  );
  const content = (
    <>
      {group.item.dot === "b" ? null : (
        <TraceMarkBullet color={group.item.dot} />
      )}
      <span className="st-sysline-text">
        {renderTraceEventContent(group.item.text, onJump)}
      </span>
      <span className="st-time">{formatTraceTimestamp(group.item.t)}</span>
    </>
  );

  if (hasTag) {
    return (
      <div
        className="st-sysline st-sysline-tag"
        data-active={active ? "true" : undefined}
        data-invocation-anchor-target={anchorTarget}
        data-row={group.row}
      >
        {content}
      </div>
    );
  }

  if (!clickable) {
    return (
      <div
        className="st-sysline"
        data-active={active ? "true" : undefined}
        data-invocation-anchor-target={anchorTarget}
        data-row={group.row}
      >
        {content}
      </div>
    );
  }

  return (
    <button
      className="st-sysline w-full border-0 bg-transparent"
      data-active={active ? "true" : undefined}
      data-invocation-anchor-target={anchorTarget}
      data-row={group.row}
      onClick={() => onJump?.(group.row)}
      type="button"
    >
      {content}
    </button>
  );
});
