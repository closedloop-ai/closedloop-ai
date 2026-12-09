"use client";

import { Button } from "@repo/design-system/components/ui/button";
import { ToneBadge } from "@repo/design-system/components/ui/primitives/status-badge";
import { cn } from "@repo/design-system/lib/utils";
import { useId } from "react";

export const UPLOADS_STATE = {
  UPLOADING: "uploading",
  PAUSED: "paused",
} as const;

export type UploadsState = (typeof UPLOADS_STATE)[keyof typeof UPLOADS_STATE];

type UploadsPauseControlBaseProps = {
  heading: string;
  summary: string;
  className?: string;
};

type UploadsPauseControlProps = UploadsPauseControlBaseProps &
  (
    | {
        state: typeof UPLOADS_STATE.UPLOADING;
        pauseLabel: string;
        onPause: () => void;
      }
    | {
        state: typeof UPLOADS_STATE.PAUSED;
        pausedLabel: string;
        resumeLabel: string;
        onResume: () => void;
        finishingUploadDetail?: string;
      }
  );

export function UploadsPauseControl(props: UploadsPauseControlProps) {
  const { heading, summary, className } = props;
  const paused = props.state === UPLOADS_STATE.PAUSED;
  const detailId = useId();

  return (
    <div
      className={cn(
        "flex flex-wrap items-start justify-between gap-x-4 gap-y-3",
        className
      )}
      data-state={props.state}
      data-testid="uploads-pause-control"
    >
      <div className="min-w-0 flex-1 space-y-1">
        <p className="font-medium text-sm">{heading}</p>
        <p
          className="text-muted-foreground text-sm"
          data-testid="uploads-pause-summary"
        >
          {summary}
        </p>
        {props.state === UPLOADS_STATE.PAUSED ? (
          <div className="inline-flex flex-wrap items-center gap-2 pt-1">
            <ToneBadge
              aria-describedby={
                props.finishingUploadDetail ? detailId : undefined
              }
              aria-label={props.pausedLabel}
              data-testid="uploads-paused-badge"
              label={props.pausedLabel}
              role="status"
              tone="warning"
            />
            {props.finishingUploadDetail ? (
              <span className="text-muted-foreground text-xs" id={detailId}>
                {props.finishingUploadDetail}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
      <Button
        onClick={paused ? props.onResume : props.onPause}
        size="sm"
        type="button"
        variant="outline"
      >
        {paused ? props.resumeLabel : props.pauseLabel}
      </Button>
    </div>
  );
}
