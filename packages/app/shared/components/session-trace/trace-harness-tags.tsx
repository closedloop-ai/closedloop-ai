"use client";

import { cn } from "@repo/design-system/lib/utils";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import {
  collectCommandDetails,
  harnessTagLabel,
  parseTraceParts,
  type TracePart,
} from "./trace-harness-tag-parse";
import type { TraceJumpHandler } from "./trace-markdown";

function TraceChipShell({
  label,
  labelClassName,
  headExtra,
  expandable,
  children,
}: Readonly<{
  label: string;
  labelClassName?: string;
  headExtra?: ReactNode;
  expandable: boolean;
  children?: ReactNode;
}>) {
  const [open, setOpen] = useState(false);
  const head = (
    <>
      <span className={cn("st-tag-name", labelClassName)}>{label}</span>
      {headExtra}
    </>
  );

  if (!expandable) {
    return (
      <div className="st-tag">
        <span className="st-tag-head st-tag-head-static">{head}</span>
      </div>
    );
  }

  return (
    <div className={cn("st-tag", open && "open")}>
      <button
        aria-expanded={open}
        className="st-tag-head"
        onClick={(event) => {
          event.stopPropagation();
          setOpen((value) => !value);
        }}
        type="button"
      >
        {open ? (
          <ChevronDownIcon aria-hidden className="st-tag-chev size-3.5" />
        ) : (
          <ChevronRightIcon aria-hidden className="st-tag-chev size-3.5" />
        )}
        {head}
      </button>
      {open ? <div className="st-tag-body">{children}</div> : null}
    </div>
  );
}

export function TraceTagChip({
  name,
  inner,
  onJump,
  renderInner,
}: Readonly<{
  name: string;
  inner: string;
  onJump?: TraceJumpHandler;
  renderInner: (inner: string, onJump?: TraceJumpHandler) => ReactNode;
}>) {
  return (
    <TraceChipShell expandable label={harnessTagLabel(name)}>
      {inner ? renderInner(inner, onJump) : null}
    </TraceChipShell>
  );
}

export function TraceCommandChip({
  name,
  message,
  args,
  onJump,
  renderValue,
}: Readonly<{
  name: string;
  message: string | null;
  args: string | null;
  onJump?: TraceJumpHandler;
  renderValue: (value: string, onJump?: TraceJumpHandler) => ReactNode;
}>) {
  const details = collectCommandDetails(name, message, args);

  return (
    <TraceChipShell
      expandable={details.length > 0}
      headExtra={
        args ? (
          <span className="st-tag-args mono" title={args}>
            {args}
          </span>
        ) : null
      }
      label={name}
      labelClassName="st-tag-name-cmd mono"
    >
      <dl>
        {details.map((detail) => (
          <div className="st-tag-detail st-toolrow-field" key={detail.label}>
            <dt className="st-toolrow-field-label">{detail.label}</dt>
            <dd>{renderValue(detail.value, onJump)}</dd>
          </div>
        ))}
      </dl>
    </TraceChipShell>
  );
}

const TRACE_LINK_PATTERN = /(#\d+)/g;

export function renderTraceLinks(
  text: string,
  onJump?: TraceJumpHandler
): ReactNode {
  if (!onJump) {
    return text;
  }
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const match of text.matchAll(TRACE_LINK_PATTERN)) {
    const part = match[0];
    const matchIndex = match.index;
    if (matchIndex > cursor) {
      parts.push(text.slice(cursor, matchIndex));
    }
    const row = Number(part.slice(1));
    parts.push(
      <button
        className="st-link inline border-0 bg-transparent p-0 font-[inherit]"
        key={`${part}-${matchIndex}`}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          if (Number.isFinite(row)) {
            onJump?.(row);
          }
        }}
        type="button"
      >
        {part}
      </button>
    );
    cursor = matchIndex + part.length;
  }
  if (cursor < text.length) {
    parts.push(text.slice(cursor));
  }
  return parts.length > 0 ? parts : text;
}

export function renderTraceEventContent(
  text: string,
  onJump?: TraceJumpHandler
): ReactNode {
  const parts = parseTraceParts(text);
  if (parts.every((part) => part.kind === "md")) {
    return renderTraceLinks(text, onJump);
  }
  return parts.map((part) => renderTraceEventPart(part, onJump));
}

export function renderCommandPart(
  part: Extract<TracePart, { kind: "command" }>,
  onJump: TraceJumpHandler | undefined,
  renderValue: (value: string, onJump?: TraceJumpHandler) => ReactNode
): ReactNode {
  return (
    <TraceCommandChip
      args={part.args}
      key={`command-${part.id}-${part.name}`}
      message={part.message}
      name={part.name}
      onJump={onJump}
      renderValue={renderValue}
    />
  );
}

function renderTraceEventPart(
  part: TracePart,
  onJump?: TraceJumpHandler
): ReactNode {
  if (part.kind === "command") {
    return renderCommandPart(part, onJump, renderTraceLinks);
  }
  if (part.kind === "tag") {
    return (
      <TraceTagChip
        inner={part.inner}
        key={`tag-${part.id}-${part.name}`}
        name={part.name}
        onJump={onJump}
        renderInner={renderTraceLinks}
      />
    );
  }
  return (
    <span key={`md-${part.id}`}>{renderTraceLinks(part.text, onJump)}</span>
  );
}
