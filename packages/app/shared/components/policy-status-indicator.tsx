"use client";

import { Button } from "@repo/design-system/components/ui/button";
import { ToneBadge } from "@repo/design-system/components/ui/primitives/status-badge";
import type { Tone } from "@repo/design-system/components/ui/types";
import { cn } from "@repo/design-system/lib/utils";
import { useId } from "react";

export const POLICY_STATUS = {
  ACTIVE: "active",
  PENDING: "pending",
  FAILED: "failed",
  UNAVAILABLE: "unavailable",
} as const;

export type PolicyStatus = (typeof POLICY_STATUS)[keyof typeof POLICY_STATUS];

const POLICY_STATUS_TONE: Record<PolicyStatus, Tone> = {
  [POLICY_STATUS.ACTIVE]: "success",
  [POLICY_STATUS.PENDING]: "info",
  [POLICY_STATUS.FAILED]: "danger",
  [POLICY_STATUS.UNAVAILABLE]: "muted",
};

type PolicyStatusIndicatorBaseProps = {
  label: string;
  detail?: string;
  className?: string;
};

export type PolicyStatusIndicatorProps = PolicyStatusIndicatorBaseProps &
  (
    | {
        status: Exclude<PolicyStatus, typeof POLICY_STATUS.FAILED>;
      }
    | {
        status: typeof POLICY_STATUS.FAILED;
        onRetry: () => void;
        retryLabel: string;
      }
  );

export function PolicyStatusIndicator(props: PolicyStatusIndicatorProps) {
  const { status, label, detail, className } = props;
  const detailId = useId();

  return (
    <div
      className={cn("inline-flex flex-wrap items-center gap-2", className)}
      data-state={status}
      data-testid="policy-status-indicator"
    >
      <ToneBadge
        aria-describedby={detail ? detailId : undefined}
        aria-label={label}
        label={label}
        pulse={status === POLICY_STATUS.PENDING}
        role="status"
        tone={POLICY_STATUS_TONE[status]}
      />
      {detail ? (
        <span className="text-muted-foreground text-xs" id={detailId}>
          {detail}
        </span>
      ) : null}
      {props.status === POLICY_STATUS.FAILED ? (
        <Button
          onClick={props.onRetry}
          size="sm"
          type="button"
          variant="outline"
        >
          {props.retryLabel}
        </Button>
      ) : null}
    </div>
  );
}
