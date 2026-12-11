"use client";

import {
  SESSION_UPLOAD_STATE_TONE,
  SessionUploadState,
} from "@repo/app/shared/lib/upload-state";
import { ToneBadge } from "@repo/design-system/components/ui/primitives/status-badge";
import type { Tone } from "@repo/design-system/components/ui/types";
import { cn } from "@repo/design-system/lib/utils";
import { useId } from "react";

export type UploadQueueCounts = {
  queued: number;
  inFlight: number;
  failed: number;
};

export type UploadQueueViewCopy = {
  heading: string;
  queuedLabel: string;
  inFlightLabel: string;
  failedLabel: string;
  emptyText: string;
  unmeasuredText: string;
};

export type UploadQueueViewProps = {
  counts: UploadQueueCounts | null;
  copy: UploadQueueViewCopy;
  className?: string;
};

type UploadQueueRow = {
  key: keyof UploadQueueCounts;
  labelSlot: keyof UploadQueueViewCopy;
  tone: Tone;
};

const ROWS: readonly UploadQueueRow[] = [
  {
    key: "queued",
    labelSlot: "queuedLabel",
    tone: SESSION_UPLOAD_STATE_TONE[SessionUploadState.LocalOnly],
  },
  {
    key: "inFlight",
    labelSlot: "inFlightLabel",
    tone: SESSION_UPLOAD_STATE_TONE[SessionUploadState.Uploading],
  },
  {
    key: "failed",
    labelSlot: "failedLabel",
    tone: SESSION_UPLOAD_STATE_TONE[SessionUploadState.Failed],
  },
];

export function resolveUploadQueueViewState(
  counts: UploadQueueCounts | null
): "unmeasured" | "empty" | "list" {
  if (counts === null) {
    return "unmeasured";
  }
  return counts.queued + counts.inFlight + counts.failed === 0
    ? "empty"
    : "list";
}

export function UploadQueueView({
  counts,
  copy,
  className,
}: UploadQueueViewProps) {
  const headingId = useId();
  const state = resolveUploadQueueViewState(counts);

  return (
    <div
      className={cn("space-y-2", className)}
      data-state={state}
      data-testid="upload-queue-view"
    >
      <p className="font-medium text-sm" id={headingId}>
        {copy.heading}
      </p>
      {counts === null || state !== "list" ? (
        <p
          className="text-muted-foreground text-sm"
          data-testid="upload-queue-view-message"
        >
          {state === "empty" ? copy.emptyText : copy.unmeasuredText}
        </p>
      ) : (
        <ul aria-labelledby={headingId} className="space-y-2">
          {ROWS.map((row) => (
            <li
              className="flex items-center justify-between gap-4"
              data-testid={`upload-queue-view-row-${row.key}`}
              key={row.key}
            >
              <ToneBadge
                label={copy[row.labelSlot]}
                pulse={row.key === "inFlight" && counts.inFlight > 0}
                tone={row.tone}
              />
              <span className="font-medium text-sm tabular-nums">
                {counts[row.key].toLocaleString()}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
