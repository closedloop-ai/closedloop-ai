"use client";

import {
  resolveToolCallDetailState,
  type ToolItem,
  toolCallDetailEmptyMessage,
} from "@repo/api/src/types/agent-session-tool-call";
import { formatDurationMs } from "@repo/app/shared/lib/format-duration-ms";

export function SessionTraceToolRowDetail({
  tool,
}: Readonly<{ tool: ToolItem }>) {
  const emptyMessage = toolCallDetailEmptyMessage(
    resolveToolCallDetailState(tool)
  );
  const hasDetail = Boolean(
    tool.input || tool.output || tool.durationMs !== undefined || tool.status
  );
  if (!hasDetail) {
    return (
      <div className="st-toolrow-detail">
        <div className="st-toolrow-empty">
          {emptyMessage ?? toolCallDetailEmptyMessage("unavailable")}
        </div>
      </div>
    );
  }

  const meta = [
    tool.status,
    tool.durationMs === undefined ? null : formatDurationMs(tool.durationMs),
  ].filter(Boolean);

  return (
    <div className="st-toolrow-detail">
      {tool.input ? (
        <TraceToolRowField
          label="Command"
          text={tool.input}
          truncated={tool.inputTruncated}
        />
      ) : null}
      {tool.output ? (
        <TraceToolRowField
          label="Output"
          text={tool.output}
          truncated={tool.outputTruncated}
        />
      ) : null}
      {meta.length > 0 ? (
        <div className="st-toolrow-meta mono">{meta.join(" · ")}</div>
      ) : null}
    </div>
  );
}

function TraceToolRowField({
  label,
  text,
  truncated,
}: Readonly<{ label: string; text: string; truncated?: boolean }>) {
  return (
    <div className="st-toolrow-field">
      <span className="st-toolrow-field-label">{label}</span>
      <pre className="st-toolrow-code mono">
        {text}
        {truncated ? "\n… (truncated)" : ""}
      </pre>
    </div>
  );
}
