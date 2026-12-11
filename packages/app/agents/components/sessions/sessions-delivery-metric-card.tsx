"use client";

import { ConnectGitHubIndicator } from "@repo/app/branches/components/connect-github-indicator";
import type { GitHubConnectTarget } from "@repo/app/github/lib/github-connect-target";
import { KpiDeltaPlaceholder } from "@repo/app/insights/components/kpi-delta-placeholder";
import { GatedMetricIndicatorVariant } from "@repo/app/shared/components/gated-metric-indicator";
import { KPI_NO_VALUE } from "@repo/app/shared/lib/format-utils";
import { MetricCard } from "@repo/design-system/components/ui/primitives/metric-card";
import type { MetricDeltaTreatment } from "@repo/design-system/components/ui/primitives/metric-polarity";
import type { ReactNode } from "react";
import type { SessionSummaryDeltas } from "../../lib/session-summary-deltas";
import {
  type SessionsDeltaSlotProps,
  SUMMARY_COMPARISON_PENDING,
} from "./sessions-summary-delta-slots";

export function DeliveryMetricCard({
  label,
  value,
  formatValue,
  availableDetail,
  info,
  cardClassName,
  isError,
  signedOut,
  deltaProps,
  deltaPlaceholder,
  deltaTreatment,
  unavailableReason,
  githubDisconnected = false,
  githubConnect,
}: {
  label: string;
  value: number | null | undefined;
  formatValue: (value: number) => string;
  availableDetail: string;
  info: { what: string; how: string };
  cardClassName: string;
  isError: boolean;
  signedOut: boolean;
  deltaProps?: SessionsDeltaSlotProps;
  deltaPlaceholder?: ReactNode;
  deltaTreatment: MetricDeltaTreatment;
  unavailableReason?: string | null;
  githubDisconnected?: boolean;
  githubConnect?: GitHubConnectTarget;
}) {
  const renderGatedCard = () => (
    <MetricCard
      className={cardClassName}
      deltaTreatment={deltaTreatment}
      detail={
        <ConnectGitHubIndicator
          connect={githubConnect}
          variant={GatedMetricIndicatorVariant.Card}
          withSupportingCopy
        />
      }
      info={info}
      label={label}
      value={null}
    />
  );

  if (signedOut) {
    return renderGatedCard();
  }

  if (!isError && unavailableReason) {
    return (
      <MetricCard
        className={cardClassName}
        deltaTreatment={deltaTreatment}
        detail={`${UNAVAILABLE_DETAIL} — ${unavailableReason}`}
        info={info}
        label={label}
        muted
        value={KPI_NO_VALUE}
        valueUnavailableLabel={KPI_NO_VALUE}
      />
    );
  }

  const hasValue = !isError && value != null && Number.isFinite(value);
  if (hasValue) {
    return (
      <MetricCard
        className={cardClassName}
        {...deltaProps}
        deltaPlaceholder={deltaPlaceholder}
        deltaTreatment={deltaTreatment}
        detail={availableDetail}
        info={info}
        label={label}
        value={formatValue(value)}
      />
    );
  }

  if (isError) {
    return (
      <MetricCard
        className={cardClassName}
        deltaTreatment={deltaTreatment}
        detail={UNAVAILABLE_DETAIL}
        info={info}
        label={label}
        muted
        value={KPI_NO_VALUE}
        valueUnavailableLabel={KPI_NO_VALUE}
      />
    );
  }

  if (githubDisconnected) {
    return renderGatedCard();
  }

  return (
    <MetricCard
      className={cardClassName}
      deltaTreatment={deltaTreatment}
      detail={availableDetail}
      info={info}
      label={label}
      value={KPI_NO_VALUE}
      valueUnavailableLabel={KPI_NO_VALUE}
    />
  );
}

export function resolveDeliveryDeltaPlaceholder(
  deltas: SessionSummaryDeltas | undefined,
  reason?: string,
  honestLoadingEnabled = false
): ReactNode {
  if (!deltas) {
    return undefined;
  }
  if (honestLoadingEnabled && deltas.pending && reason === undefined) {
    return SUMMARY_COMPARISON_PENDING;
  }
  return <KpiDeltaPlaceholder reason={reason} />;
}

const UNAVAILABLE_DETAIL = "Unavailable";
