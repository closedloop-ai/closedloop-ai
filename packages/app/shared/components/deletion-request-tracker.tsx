"use client";

import { Button } from "@repo/design-system/components/ui/button";
import { ToneBadge } from "@repo/design-system/components/ui/primitives/status-badge";
import type { Tone } from "@repo/design-system/components/ui/types";
import { cn } from "@repo/design-system/lib/utils";
import { useId } from "react";

export const DELETION_REQUEST_STATUS = {
  PENDING: "pending",
  COMPLETED: "completed",
  FAILED: "failed",
  UNAVAILABLE: "unavailable",
} as const;

export type DeletionRequestStatus =
  (typeof DELETION_REQUEST_STATUS)[keyof typeof DELETION_REQUEST_STATUS];

export type DeletionRequest =
  | {
      status: typeof DELETION_REQUEST_STATUS.PENDING;
      detail?: string;
    }
  | {
      status: typeof DELETION_REQUEST_STATUS.COMPLETED;
      verified: true;
      evidence: string;
    }
  | {
      status: typeof DELETION_REQUEST_STATUS.FAILED;
      detail?: string;
    }
  | {
      status: typeof DELETION_REQUEST_STATUS.UNAVAILABLE;
    };

export type DeletionRequestTrackerCopy = {
  pendingLabel: string;
  completedLabel: string;
  failedLabel: string;
  unavailableLabel: string;
  unavailableExplanation: string;
  retryLabel: string;
};

export type DeletionRequestTrackerProps = {
  request: DeletionRequest;
  copy: DeletionRequestTrackerCopy;
  onRetry: () => void;
  isRetrying?: boolean;
  className?: string;
};

export function resolveDeletionRequestStatus(
  request: DeletionRequest
): DeletionRequestStatus {
  if (request.status === DELETION_REQUEST_STATUS.COMPLETED) {
    return request.verified === true
      ? DELETION_REQUEST_STATUS.COMPLETED
      : DELETION_REQUEST_STATUS.PENDING;
  }
  return request.status;
}

const DELETION_REQUEST_TONE: Record<DeletionRequestStatus, Tone> = {
  [DELETION_REQUEST_STATUS.PENDING]: "info",
  [DELETION_REQUEST_STATUS.COMPLETED]: "success",
  [DELETION_REQUEST_STATUS.FAILED]: "danger",
  [DELETION_REQUEST_STATUS.UNAVAILABLE]: "muted",
};

const LABEL_SLOT: Record<
  DeletionRequestStatus,
  keyof DeletionRequestTrackerCopy
> = {
  [DELETION_REQUEST_STATUS.PENDING]: "pendingLabel",
  [DELETION_REQUEST_STATUS.COMPLETED]: "completedLabel",
  [DELETION_REQUEST_STATUS.FAILED]: "failedLabel",
  [DELETION_REQUEST_STATUS.UNAVAILABLE]: "unavailableLabel",
};

function detailFor(
  request: DeletionRequest,
  status: DeletionRequestStatus,
  copy: DeletionRequestTrackerCopy
): string | undefined {
  switch (status) {
    case DELETION_REQUEST_STATUS.COMPLETED:
      return request.status === DELETION_REQUEST_STATUS.COMPLETED
        ? request.evidence
        : undefined;
    case DELETION_REQUEST_STATUS.UNAVAILABLE:
      return copy.unavailableExplanation;
    case DELETION_REQUEST_STATUS.PENDING:
    case DELETION_REQUEST_STATUS.FAILED:
      return request.status === status && "detail" in request
        ? request.detail
        : undefined;
    default: {
      const unhandled: never = status;
      return unhandled;
    }
  }
}

export function DeletionRequestTracker({
  request,
  copy,
  onRetry,
  isRetrying = false,
  className,
}: DeletionRequestTrackerProps) {
  const labelId = useId();
  const detailId = useId();
  const status = resolveDeletionRequestStatus(request);
  const label = copy[LABEL_SLOT[status]];
  const detail = detailFor(request, status, copy);

  return (
    <div
      className={cn("flex min-w-0 flex-wrap items-start gap-2", className)}
      data-state={status}
      data-testid="deletion-request-tracker"
    >
      <div
        aria-atomic="true"
        aria-describedby={detail ? detailId : undefined}
        aria-labelledby={labelId}
        className="flex min-w-0 flex-col items-start gap-1.5"
        data-testid="deletion-request-tracker-status"
        role="status"
      >
        <ToneBadge
          id={labelId}
          label={label}
          pulse={status === DELETION_REQUEST_STATUS.PENDING}
          tone={DELETION_REQUEST_TONE[status]}
        />
        {detail ? (
          <p
            className="break-words text-muted-foreground text-xs"
            id={detailId}
          >
            {detail}
          </p>
        ) : null}
      </div>
      {status === DELETION_REQUEST_STATUS.FAILED ? (
        <Button
          disabled={isRetrying}
          onClick={onRetry}
          size="sm"
          type="button"
          variant="outline"
        >
          {copy.retryLabel}
        </Button>
      ) : null}
    </div>
  );
}
