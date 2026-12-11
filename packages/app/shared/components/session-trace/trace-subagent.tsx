"use client";

import type { AgentComponentInvocationAnchor } from "@repo/api/src/types/agent-component-invocation";
import type { TurnItem } from "@repo/api/src/types/agent-session";
import { cn } from "@repo/design-system/lib/utils";
import { BotIcon, ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { Fragment, useState } from "react";
import { transcriptIdentityMatchesInvocationAnchor } from "../../lib/session-trace/transcript-turn-items";
import { getTraceOccurrenceKey } from "./trace-occurrence-key";

type SubagentItem = Extract<TurnItem, { type: "subagent" }>;

export function SessionTraceSubagent({
  item,
  invocationAnchor,
}: Readonly<{
  item: SubagentItem;
  invocationAnchor?: AgentComponentInvocationAnchor | null;
}>) {
  const anchored = transcriptIdentityMatchesInvocationAnchor(
    item.transcriptIdentity,
    invocationAnchor
  );
  const [userOpen, setUserOpen] = useState(false);
  const open = anchored || userOpen;
  const metaParts = buildSubagentMetaParts(item);
  const bodyLines = buildSubagentBodyLines(item.body);
  const eventCount = countSubagentEvents(item.body);
  const label = buildSubagentLabel(item);
  const expandable = item.body.length > 0;
  const summaryContent = (
    <>
      <BotIcon aria-hidden className="st-sub-icon size-3.5" />
      <span className="sr-only">{SUBAGENT_FALLBACK_LABEL} </span>
      <span className="st-sub-sum">{label}</span>
      {eventCount > 0 ? (
        <span className="st-sub-count">{formatEventCount(eventCount)}</span>
      ) : null}
      {metaParts.length > 0 ? (
        <span className="st-sub-meta mono">
          {metaParts.map((part, index) => (
            <Fragment key={part.kind}>
              {index > 0 ? (
                <span className="st-sub-meta-sep">
                  {SUBAGENT_META_SEPARATOR}
                </span>
              ) : null}
              <span
                className={cn(
                  "st-sub-meta-part",
                  part.kind === "cost" && "cost"
                )}
                title={part.kind === "cost" ? SUBAGENT_COST_TITLE : undefined}
              >
                {part.text}
              </span>
            </Fragment>
          ))}
        </span>
      ) : null}
    </>
  );

  return (
    <div
      className="st-sub"
      data-invocation-anchor-target={anchored ? "true" : undefined}
    >
      {expandable ? (
        <button
          aria-expanded={open}
          className="st-sub-head"
          onClick={() => setUserOpen((value) => !value)}
          type="button"
        >
          {summaryContent}
          {open ? (
            <ChevronDownIcon aria-hidden className="st-sub-chev size-3.5" />
          ) : (
            <ChevronRightIcon aria-hidden className="st-sub-chev size-3.5" />
          )}
        </button>
      ) : (
        <div className="st-sub-head st-sub-head-static">{summaryContent}</div>
      )}
      {expandable && open ? (
        <div className="st-sub-body">
          {item.model ? (
            <div className="st-sub-info mono">{item.model}</div>
          ) : null}
          {bodyLines.map(({ key, line }) => (
            <SubagentBodyLine key={key} line={line} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function SubagentBodyLine({
  line,
}: Readonly<{
  line: SubagentItem["body"][number];
}>) {
  const className = `st-sub-ln k-${getSubagentLineKindClassName(line.kind)}`;
  return (
    <div className={cn(className, line.err && "text-destructive")}>
      {line.kind === "tool" ? (
        <span className="st-sub-ln-t mono">{line.text}</span>
      ) : (
        <span className="st-sub-ln-x">{line.text}</span>
      )}
    </div>
  );
}

function getSubagentLineKindClassName(kind: string): string {
  if (kind === "task") {
    return "task";
  }
  if (kind === "tool") {
    return "tool";
  }
  if (kind === "status") {
    return "status";
  }
  return "say";
}

function countSubagentEvents(body: SubagentItem["body"]): number {
  let count = 0;
  for (const line of body) {
    if ((line.kind === "tool" || line.kind === "event") && line.t) {
      count += 1;
    }
  }
  return count;
}

function formatEventCount(count: number): string {
  return `(${count.toLocaleString()} ${count === 1 ? "event" : "events"})`;
}

function buildSubagentLabel(item: SubagentItem): string {
  const name = item.sub || SUBAGENT_FALLBACK_LABEL;
  if (item.subagentType && item.subagentType !== item.sub) {
    return `${name} (${item.subagentType})`;
  }
  return name;
}

function buildSubagentMetaParts(item: SubagentItem): SubagentMetaPart[] {
  const parts: SubagentMetaPart[] = [];
  if (item.duration) {
    parts.push({ kind: "duration", text: item.duration });
  }
  if (item.tokens) {
    parts.push({ kind: "tokens", text: item.tokens });
  }
  if (item.cost) {
    parts.push({ kind: "cost", text: item.cost });
  }
  return parts;
}

function buildSubagentBodyLines(
  body: SubagentItem["body"]
): SubagentBodyLineRow[] {
  const keyCounts = new Map<string, number>();
  return body.map((line) => {
    const baseKey = `${line.kind}-${line.t ?? "no-time"}-${line.text}`;
    return {
      key: getTraceOccurrenceKey(baseKey, keyCounts),
      line,
    };
  });
}

type SubagentBodyLineRow = {
  key: string;
  line: SubagentItem["body"][number];
};

type SubagentMetaPart = {
  kind: "duration" | "tokens" | "cost";
  text: string;
};

const SUBAGENT_META_SEPARATOR = " · ";
const SUBAGENT_FALLBACK_LABEL = "Sub-agent";
const SUBAGENT_COST_TITLE = "Cost attributed to this sub-agent";
