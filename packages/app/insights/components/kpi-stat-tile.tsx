"use client";

import type { KpiStat } from "@repo/api/src/types/insights";
import { TOTAL_ESTIMATED_COST_COPY } from "@repo/api/src/types/total-estimated-cost-copy";
import { useMetricCardHideUnavailable } from "@repo/app/shared/feature-flags/use-metric-card-hide-unavailable";
import { useMetricDeltaTreatment } from "@repo/app/shared/feature-flags/use-metric-delta-treatment";
import { Button } from "@repo/design-system/components/ui/button";
import { MetricCard } from "@repo/design-system/components/ui/primitives/metric-card";
import {
  DELTA_SENTIMENT_TEXT_CLASS,
  deltaSentiment,
  deltaVerdictCaption,
  isComparableDelta,
  type MetricDeltaTreatment,
  type MetricPolarity,
} from "@repo/design-system/components/ui/primitives/metric-polarity";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  GripVerticalIcon,
  MinusIcon,
  PencilIcon,
  PinIcon,
  Trash2Icon,
} from "lucide-react";
import type { ReactNode } from "react";
import { formatDelta, formatKpiTileValue } from "../lib/format";
import { kpiNoComparisonReason } from "../lib/kpi-no-comparison-copy";
import { INSIGHTS_COST_KPI_TILE_ID } from "../lib/tile-catalog";
import { EmptyTile } from "./empty-tile";
import { InfoTip } from "./info-tip";
import { KpiDeltaPlaceholder } from "./kpi-delta-placeholder";
import { ResizeButtons } from "./resize-buttons";

export function KpiMetricTile({
  tileId,
  title,
  kpi,
  polarity,
  unitLabel,
  pinned,
  onTogglePin,
  onEditTile,
  onResizeWidth,
  showDragHandle = false,
  showResizeControls = false,
  availabilityDetail,
  loading = false,
}: {
  tileId: string;
  title: string;
  kpi: KpiStat | undefined;
  polarity: MetricPolarity;
  unitLabel?: ReactNode;
  pinned: boolean;
  onTogglePin?: (id: string) => void;
  onEditTile?: (id: string) => void;
  onResizeWidth?: (id: string, width: number) => void;
  showDragHandle?: boolean;
  showResizeControls?: boolean;
  availabilityDetail?: ReactNode;
  loading?: boolean;
}) {
  const deltaTreatment = useMetricDeltaTreatment();
  const hideUnavailable = useMetricCardHideUnavailable();
  const copy =
    tileId === INSIGHTS_COST_KPI_TILE_ID
      ? {
          label: TOTAL_ESTIMATED_COST_COPY.label,
          info: TOTAL_ESTIMATED_COST_COPY.info,
        }
      : {
          label: title,
          info: kpi?.sub ? { what: kpi.sub } : undefined,
        };
  if (
    hideUnavailable &&
    !availabilityDetail &&
    kpi &&
    isKpiValueAbsent(kpi.value)
  ) {
    return null;
  }
  let body: ReactNode = <EmptyTile />;
  if (loading && !kpi) {
    body = (
      <MetricCard
        className="h-full"
        info={copy.info}
        label={copy.label}
        loading
        value={null}
      />
    );
  } else if (availabilityDetail) {
    body = (
      <MetricCard
        className="h-full"
        detail={availabilityDetail}
        info={copy.info}
        label={copy.label}
        value={null}
      />
    );
  } else if (kpi) {
    body = (
      <MetricCard
        className="h-full"
        info={copy.info}
        label={copy.label}
        trend={
          <TrendBadge
            deltaPct={kpi.deltaPct}
            noComparisonReason={kpiNoComparisonReason(kpi.deltaBasis)}
            polarity={polarity}
            treatment={deltaTreatment}
          />
        }
        unitLabel={unitLabel}
        value={formatKpiTileValue(kpi.value, kpi.format)}
      />
    );
  }

  return (
    <div className="relative h-full">
      {body}
      <div className="absolute top-2 right-2 z-[10000] flex items-center gap-0.5 rounded-md border bg-background/95 p-0.5 opacity-0 touch:opacity-100 shadow-sm transition-opacity focus-within:opacity-100 group-hover:opacity-100">
        {showDragHandle ? (
          <GripVerticalIcon className="insights-drag-handle size-4 cursor-move text-muted-foreground" />
        ) : null}
        <div className="flex items-center gap-0.5">
          {showResizeControls && onResizeWidth ? (
            <ResizeButtons
              className="bg-card"
              onResize={(width) => onResizeWidth(tileId, width)}
            />
          ) : null}
          {onEditTile ? (
            <Button
              aria-label="Edit widget"
              className="insights-widget-control size-6"
              onClick={(event) => {
                event.stopPropagation();
                onEditTile(tileId);
              }}
              onMouseDown={(event) => event.stopPropagation()}
              onPointerDown={(event) => event.stopPropagation()}
              size="icon"
              type="button"
              variant="ghost"
            >
              <PencilIcon className="size-3.5" />
            </Button>
          ) : null}
          <InfoTip tileId={tileId} />
        </div>
        {onTogglePin ? (
          <Button
            aria-label={pinned ? "Remove widget" : "Pin tile"}
            aria-pressed={pinned}
            className="insights-widget-control size-6"
            onClick={(event) => {
              event.stopPropagation();
              onTogglePin(tileId);
            }}
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
            size="icon"
            variant="ghost"
          >
            {pinned ? (
              <Trash2Icon className="size-3.5" />
            ) : (
              <PinIcon className="size-3.5" />
            )}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function TrendBadge({
  deltaPct,
  polarity,
  noComparisonReason,
  treatment,
}: {
  deltaPct: number | null;
  polarity: MetricPolarity;
  treatment: MetricDeltaTreatment;
  noComparisonReason?: string;
}) {
  const delta = formatDelta(deltaPct);
  if (deltaPct === null || !delta || !isComparableDelta(deltaPct)) {
    return <KpiDeltaPlaceholder reason={noComparisonReason} variant="bare" />;
  }
  const sentiment = deltaSentiment(deltaPct, polarity);
  const verdict = deltaVerdictCaption(sentiment, treatment);
  return (
    <span
      className={`flex min-w-0 flex-wrap items-center gap-x-0.5 gap-y-0 ${DELTA_SENTIMENT_TEXT_CLASS[sentiment]}`}
      data-testid="kpi-trend-chip"
    >
      <span className="inline-flex items-center gap-0.5">
        <TrendDirectionIcon deltaPct={deltaPct} />
        <span>{delta}</span>
      </span>
      {verdict ? (
        <span className="font-normal text-muted-foreground">{verdict}</span>
      ) : null}
    </span>
  );
}

function TrendDirectionIcon({ deltaPct }: { deltaPct: number }) {
  if (deltaPct === 0) {
    return <MinusIcon className="size-3" />;
  }
  if (deltaPct > 0) {
    return <ArrowUpIcon className="size-3" />;
  }
  return <ArrowDownIcon className="size-3" />;
}

export function isKpiValueAbsent(value: number | null | undefined): boolean {
  return value == null;
}
