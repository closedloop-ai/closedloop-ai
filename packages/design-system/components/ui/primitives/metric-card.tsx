"use client";

import { Badge } from "@closedloop-ai/design-system/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@closedloop-ai/design-system/components/ui/card";
import { formatMetricValue } from "@closedloop-ai/design-system/components/ui/primitives/format-metric-value";
import { InfoHint } from "@closedloop-ai/design-system/components/ui/primitives/info-hint";
import {
  deltaPillClass,
  deltaPillGeometryClass,
  deltaSentiment,
  deltaVerdictCaption,
  isComparableDelta,
  MetricDeltaTreatment,
  MetricPolarity,
} from "@closedloop-ai/design-system/components/ui/primitives/metric-polarity";
import { Sparkline } from "@closedloop-ai/design-system/components/ui/primitives/sparkline";
import { Skeleton } from "@closedloop-ai/design-system/components/ui/skeleton";
import { cn } from "@closedloop-ai/design-system/lib/utils";
import { formatDeltaPct, MAX_DELTA_PCT } from "@closedloop-ai/loops-api/insights";
import { MinusIcon, TrendingDownIcon, TrendingUpIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";


























































export const METRIC_CARD_LABEL_JOIN_SLOT = "metric-card-label-join";


export const METRIC_CARD_LABEL_TEXT_SLOT = "metric-card-label-text";


export const METRIC_CARD_NO_DATA_LABEL = "No data";
















type MetricCardDeltaProps =
  | {





      delta: number;








      deltaPolarity: MetricPolarity;
    }
  | {
      delta?: undefined;

      deltaPolarity?: never;
    };

type MetricCardBaseProps = {
  label: string;







  value: string | number | null | undefined;

  unitLabel?: ReactNode;
  detail?: ReactNode;
  trend?: ReactNode;













  lanes?: ReactNode;
  className?: string;

  info?: { what: string; how?: string };






  deltaPlaceholder?: ReactNode;






  deltaCapped?: boolean;

  deltaLabel?: ReactNode;









  deltaTreatment?: MetricDeltaTreatment;





  sparkline?: readonly (number | null | undefined)[];
  /**
   * Draw {@link sparkline} in the delta slot even when this card has no
   * comparable numeric delta (ISS-10363).
   *
   * The series and the delta are two different operands answering two different
   * questions — what the period looked like, and how it compares to the one
   * before it. Shipped, the trend mark lives INSIDE the delta chip, so a card
   * with a valid series and no prior window drew nothing: one absent operand
   * deleted a capability computed from the other. On Branches that is every card
   * in every window, because no producer supplies a prior figure (ISS-10208).
   *
   * This is an ISS-4779 rollout opt-in, NOT a judgment about the data: it lets
   * each of this primitive's four surfaces adopt the standalone mark behind its
   * own PostHog gate instead of inheriting a new look from a primitive bump, the
   * same reason {@link deltaTreatment} defaults to Legacy. It can only ever ADD
   * the mark — a card that is off renders byte-for-byte what it ships today, and
   * a card that is on still draws nothing without two finite points. Only a
   * loading card that also sets {@link reserveLoadingTrend} holds a row for it.
   */
  sparklineWithoutDelta?: boolean;
  /**
   * ISS-14493 IL-19: while `loading`, hold the standalone trend row (a skeleton
   * the mark's size) so the card does not grow when the trend arrives. Set it
   * only where the caller's read can deliver a trend; a card that sets it and
   * then gets fewer than two finite points still loses the row when it settles.
   * Needs {@link sparklineWithoutDelta}; off, the loading card is unchanged.
   */
  reserveLoadingTrend?: boolean;




  placeholder?: boolean;







  muted?: boolean;








  loading?: boolean;









  valueUnavailable?: boolean;

  valueUnavailableLabel?: ReactNode;

















  hideWhenUnavailable?: boolean;
};



type MetricCardProps = MetricCardBaseProps &
  MetricCardDeltaProps &
  ComponentProps<typeof Card>;

export function MetricCard({
  label,
  value,
  unitLabel,
  detail,
  trend,
  lanes,
  className,
  info,
  delta,
  deltaPlaceholder,
  deltaCapped = false,



  deltaPolarity,
  deltaLabel,
  deltaTreatment = MetricDeltaTreatment.Legacy,
  sparkline,
  sparklineWithoutDelta = false,
  reserveLoadingTrend = false,
  placeholder = false,
  muted = false,
  loading = false,
  valueUnavailable = false,
  valueUnavailableLabel = METRIC_CARD_NO_DATA_LABEL,
  hideWhenUnavailable = false,
  ...props
}: MetricCardProps) {



  const noData = valueUnavailable || value == null;





  if (hideWhenUnavailable && noData && !(loading || muted)) {
    return null;
  }









  const showDelta =
    delta !== undefined &&
    deltaPolarity !== undefined &&
    isComparableDelta(delta);



  const showDeltaPlaceholder = !showDelta && Boolean(deltaPlaceholder);


  const showStandaloneSparkline =
    sparklineWithoutDelta &&
    !showDelta &&
    sparkline !== undefined &&
    countFinitePoints(sparkline) >= MIN_SPARKLINE_POINTS;
  // ISS-14493 IL-19: a loading card whose caller expects a trend holds its row,
  // so the band does not grow (and push the list down) when the trend arrives.
  const reserveLoadingSparkline =
    loading &&
    reserveLoadingTrend &&
    sparklineWithoutDelta &&
    !showDelta &&
    !showStandaloneSparkline;
  const hasFooter =
    reserveLoadingSparkline ||
    Boolean(detail) ||
    Boolean(trend) ||
    Boolean(lanes) ||
    showDelta ||
    showDeltaPlaceholder ||
    showStandaloneSparkline;

  return (
    <Card
      className={cn(
        "border-border bg-card",
        (placeholder || muted) && "opacity-50",
        className
      )}
      {...props}
    >
      <CardHeader
        className={cn(
          "flex min-w-0 flex-row items-start justify-between gap-4 space-y-0",



          hasFooter ? "pb-3" : "pb-0"
        )}
      >
        <div className="min-w-0 space-y-1">
          {





                                }
          <CardDescription className="flex items-center gap-1.5 font-semibold text-[11px] uppercase tracking-[0.12em]">
            {info ? (
              <span
                className="contents whitespace-nowrap"
                data-slot={METRIC_CARD_LABEL_JOIN_SLOT}
              >
                <span
                  className="contents whitespace-normal"
                  data-slot={METRIC_CARD_LABEL_TEXT_SLOT}
                >
                  {label}
                </span>
                <InfoHint
                  align="start"
                  contentClassName="w-60 space-y-1 p-3 text-xs"
















                  label={`About ${label}`}
                  triggerClassName="h-6 -my-1 -mx-1.5"
                >
                  <p className="font-medium text-xs">{info.what}</p>
                  {info.how ? (
                    <p className="text-muted-foreground text-xs">{info.how}</p>
                  ) : null}
                </InfoHint>
              </span>
            ) : (
              label
            )}
          </CardDescription>
          <CardTitle
            className={cn(
              "flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-2xl tracking-tight",





              noData && !loading
                ? "font-normal text-muted-foreground"
                : "font-semibold"
            )}
          >
            {renderMetricValue({
              loading,
              noData,
              unitLabel,
              value,
              valueUnavailableLabel,
            })}
          </CardTitle>
        </div>
        {placeholder ? (
          <Badge
            className="shrink-0 font-medium text-[10px] uppercase tracking-wide"
            variant="outline"
          >
            Sample
          </Badge>
        ) : null}
      </CardHeader>
      {hasFooter ? (
        <CardContent className="flex flex-col gap-2 pt-0">
          {showDelta ? (
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <MetricDeltaChip
                capped={deltaCapped}
                delta={delta}
                polarity={deltaPolarity}
                sparkline={sparkline}
                treatment={deltaTreatment}
              />
              <MetricDeltaCaption
                delta={delta}
                deltaLabel={deltaLabel}
                polarity={deltaPolarity}
                treatment={deltaTreatment}
              />
            </div>
          ) : null}
          {reserveLoadingSparkline ? (
            <Skeleton
              className="rounded"
              data-testid="metric-card-trend-placeholder"
              style={{ height: SPARKLINE_HEIGHT, width: SPARKLINE_WIDTH }}
            />
          ) : null}
          {showStandaloneSparkline || showDeltaPlaceholder ? (
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {showStandaloneSparkline ? (
                <span className="inline-flex items-center text-muted-foreground">
                  <Sparkline
                    className="shrink-0"
                    height={SPARKLINE_HEIGHT}
                    values={sparkline ?? []}
                    width={SPARKLINE_WIDTH}
                  />
                  {

                                                                      }
                  <span className="sr-only">{STANDALONE_SPARKLINE_LABEL}</span>
                </span>
              ) : null}
              {deltaPlaceholder}
            </div>
          ) : null}
          {detail || trend ? (
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
              <span className="min-w-0 text-muted-foreground text-sm">
                {detail}
              </span>
              {trend ? (
                <span className="font-semibold text-primary text-xs">
                  {trend}
                </span>
              ) : null}
            </div>
          ) : null}
          {lanes}
        </CardContent>
      ) : null}
    </Card>
  );
}

function renderMetricValue({
  loading,
  noData,
  unitLabel,
  value,
  valueUnavailableLabel,
}: {
  loading: boolean;
  noData: boolean;
  unitLabel: ReactNode;
  value: string | number | null | undefined;
  valueUnavailableLabel: ReactNode;
}) {
  if (loading) {



    return <Skeleton className="h-8 w-16 rounded" />;
  }
  if (noData) {


    return <span className="min-w-0 break-words">{valueUnavailableLabel}</span>;
  }
  return (
    <>
      {
                                                                                }
      <span className="min-w-0 break-words">
        {formatMetricValue(value ?? "")}
      </span>
      {unitLabel ? (
        <span className="font-medium text-muted-foreground text-xs">
          {unitLabel}
        </span>
      ) : null}
    </>
  );
}

function MetricDeltaChip({
  delta,
  sparkline,
  polarity,
  capped = false,
  treatment,
}: {
  delta: number;
  sparkline?: readonly (number | null | undefined)[];
  polarity: MetricPolarity;
  capped?: boolean;
  treatment: MetricDeltaTreatment;
}) {





  const rising = delta > 0;
  const flat = delta === 0;
  const sentiment = deltaSentiment(delta, polarity);


  const finitePoints = countFinitePoints(sparkline);





  const label = capped
    ? formatDeltaPct(rising ? MAX_DELTA_PCT : -MAX_DELTA_PCT)
    : formatDeltaPct(delta);







  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 font-medium text-[11px]",
        deltaPillGeometryClass(sentiment, treatment),
        deltaPillClass(sentiment, treatment)
      )}
      data-testid="metric-delta-chip"
    >
      {renderDeltaGlyph({ finitePoints, flat, rising, sparkline })}
      <span>{label}</span>
    </span>
  );
}











function MetricDeltaCaption({
  delta,
  deltaLabel,
  polarity,
  treatment,
}: {
  delta: number;
  deltaLabel?: ReactNode;
  polarity: MetricPolarity;
  treatment: MetricDeltaTreatment;
}) {
  const verdict = deltaVerdictCaption(deltaSentiment(delta, polarity), treatment);
  if (!(verdict || deltaLabel)) {
    return null;
  }
  return (
    <span className="min-w-0 text-muted-foreground text-xs">
      {verdict ? <span className="font-medium">{verdict}</span> : null}
      {verdict && deltaLabel ? " " : null}
      {deltaLabel}
    </span>
  );
}






function renderDeltaGlyph({
  finitePoints,
  flat,
  rising,
  sparkline,
}: {
  finitePoints: number;
  flat: boolean;
  rising: boolean;
  sparkline?: readonly (number | null | undefined)[];
}): ReactNode {
  if (finitePoints >= MIN_SPARKLINE_POINTS && sparkline) {
    return (
      <Sparkline
        className="shrink-0"
        height={SPARKLINE_HEIGHT}
        values={sparkline}
        width={SPARKLINE_WIDTH}
      />
    );
  }
  if (flat) {
    return <MinusIcon className="size-3" />;
  }
  if (rising) {
    return <TrendingUpIcon className="size-3" />;
  }
  return <TrendingDownIcon className="size-3" />;
}





const SPARKLINE_WIDTH = 26;
const SPARKLINE_HEIGHT = 11;


const MIN_SPARKLINE_POINTS = 2;







const STANDALONE_SPARKLINE_LABEL = "Trend across the period";

function countFinitePoints(
  sparkline: readonly (number | null | undefined)[] | undefined
): number {
  if (!sparkline) {
    return 0;
  }
  return sparkline.filter(
    (value) => typeof value === "number" && Number.isFinite(value)
  ).length;
}
