"use client";

import type { AgentComponentInvocationAnchor } from "@repo/api/src/types/agent-component-invocation";
import { CircleCheckIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { TraceTextAnchor } from "./trace-comments";
import { TraceEventRow } from "./trace-event-row";
import { traceGroupContainsRow } from "./trace-group-lookup";
import type { TraceGroup } from "./trace-groups";
import { TraceIdleRow } from "./trace-idle-row";
import type { GutterActorRenderer } from "./trace-row-contract";
import { TraceMessageRow, TraceReasonRow } from "./trace-rows";

export function renderTraceGroup(
  group: TraceGroup,
  activeRow: number | null | undefined,
  onJump: ((row: number) => void) | undefined,
  highlightAnchor: TraceTextAnchor | null | undefined,
  selectionEnabled: boolean,
  invocationAnchor: AgentComponentInvocationAnchor | null | undefined,
  renderGutterActor: GutterActorRenderer | undefined
): ReactNode {
  if (group.kind === "inlineNotice") {
    return group.notice.content;
  }
  if (group.kind === "event") {
    return (
      <TraceEventRow
        active={group.row === activeRow}
        group={group}
        invocationAnchor={invocationAnchor}
        onJump={onJump}
      />
    );
  }
  if (group.kind === "idle") {
    return <TraceIdleRow group={group} />;
  }
  if (group.kind === "end") {
    return (
      <div className="st-end">
        <CircleCheckIcon
          aria-hidden
          className="size-3.5 text-success-foreground"
        />
        {group.item.text}
      </div>
    );
  }
  if (group.kind === "reason") {
    return (
      <TraceReasonRow
        active={group.row === activeRow}
        group={group}
        highlightAnchor={highlightAnchor}
        invocationAnchor={invocationAnchor}
        onJump={onJump}
        renderGutterActor={renderGutterActor}
        selectionEnabled={selectionEnabled}
      />
    );
  }
  return (
    <TraceMessageRow
      active={traceGroupContainsRow(group, activeRow)}
      group={group}
      highlightAnchor={highlightAnchor}
      invocationAnchor={invocationAnchor}
      onJump={onJump}
      renderGutterActor={renderGutterActor}
      selectionEnabled={selectionEnabled}
    />
  );
}

export function scrollTraceToRow(
  container: HTMLElement | null,
  row: number
): void {
  if (!container) {
    return;
  }
  let target: HTMLElement | null = null;
  let targetRow = Number.NEGATIVE_INFINITY;
  let firstNode: HTMLElement | null = null;
  let firstRow = Number.POSITIVE_INFINITY;
  for (const node of container.querySelectorAll<HTMLElement>("[data-row]")) {
    const value = Number(node.getAttribute("data-row"));
    if (Number.isNaN(value)) {
      continue;
    }
    if (value < firstRow) {
      firstRow = value;
      firstNode = node;
    }
    if (value <= row && value > targetRow) {
      targetRow = value;
      target = node;
    }
  }
  const node = target ?? firstNode;
  if (!node) {
    return;
  }
  const containerRect = container.getBoundingClientRect();
  const nodeRect = node.getBoundingClientRect();
  const center = (container.clientHeight - nodeRect.height) / 2;
  const nextTop =
    container.scrollTop + (nodeRect.top - containerRect.top - center);
  if (typeof container.scrollTo === "function") {
    container.scrollTo({ top: nextTop, behavior: "smooth" });
    return;
  }
  container.scrollTop = nextTop;
}
