"use client";

import {
  LOC_METRIC_DEFINITION,
  LocMetricDefinitionId,
} from "@repo/api/src/types/loc-metric-definitions";
import {
  INVOCATIONS_DELTA_NOT_COMPARABLE,
  invocationsDerivation,
  isInvocationsComparable,
  type SummaryAggregate,
} from "@repo/api/src/utils/agent-component-summary-aggregate";
import { AGENT_COMPONENT_AUTHORS_LABEL } from "@repo/app/agents/lib/agent-component-authors";
import { useMetricDeltaTreatment } from "@repo/app/shared/feature-flags/use-metric-delta-treatment";
import {
  formatLocPerDollar,
  KPI_NO_VALUE,
} from "@repo/app/shared/lib/format-utils";
import { MetricCard } from "@repo/design-system/components/ui/primitives/metric-card";
import { MetricPolarity } from "@repo/design-system/components/ui/primitives/metric-polarity";
import {
  SUMMARY_CARD_SURFACE_BAND_PROPS,
  SummaryCardRow,
} from "../../../shared/components/summary-card-row";
import { NUMBER_FORMAT } from "../../lib/component-meta";

const PERCENT = 100;

function percentDelta(
  current: number,
  previous: number | undefined
): number | undefined {
  if (previous === undefined || previous === 0) {
    return undefined;
  }
  return Math.round(((current - previous) / previous) * PERCENT);
}

const COMPONENTS_CARD = {
  label: "Components",
  info: {
    what: "Agents, commands, and skills in the current view.",
    how: "Count of components in the active filter set.",
  },
} as const;

const INVOCATIONS_CARD_LABEL = "Invocations";

const INVOCATIONS_CARD_INFO = {
  what: "Invocations of the components in the current view.",
  how: "Sum of each in-view component's recorded invocations.",
} as const;

const AUTHORS_CARD = {
  label: AGENT_COMPONENT_AUTHORS_LABEL,
  info: {
    what: "Distinct authors of components in the current view.",
    how: "Unique canvas editor or session author, or git commit author where neither exists, across every visible component.",
  },
} as const;

const UNSETTLED_CARDS = [
  COMPONENTS_CARD,
  { label: INVOCATIONS_CARD_LABEL, info: INVOCATIONS_CARD_INFO },
  AUTHORS_CARD,
] as const;

const LOADING_DETAIL = "Loading…";

const UNAVAILABLE_DETAIL = "Unavailable";

export type AgentsSummaryCardsProps = {
  current: SummaryAggregate;
  previous?: SummaryAggregate;
  deltaLabel?: string;
  isLoading: boolean;
  isError: boolean;
};

export function AgentsSummaryCards({
  current,
  previous,
  deltaLabel,
  isLoading,
  isError,
}: AgentsSummaryCardsProps) {
  const deltaTreatment = useMetricDeltaTreatment();

  const invocationsExplainer = invocationsDerivation(true).explain(
    current.invocationsExact
  );
  const invocationsComparable = isInvocationsComparable(current, previous);
  const invocationsDelta = invocationsComparable
    ? percentDelta(current.invocations, previous?.invocations)
    : undefined;
  const invocationsDeltaPlaceholder =
    previous !== undefined && !invocationsComparable
      ? INVOCATIONS_DELTA_NOT_COMPARABLE
      : undefined;

  if (isLoading || isError) {
    return <UnsettledSummaryCards failed={isError} />;
  }

  const cards = [
    {
      key: "components",
      label: COMPONENTS_CARD.label,
      value: NUMBER_FORMAT.format(current.components),
      delta: percentDelta(current.components, previous?.components),
      detail: "matched by the current filters",
      info: COMPONENTS_CARD.info,
    },
    {
      key: "invocations",
      label: INVOCATIONS_CARD_LABEL,
      value: NUMBER_FORMAT.format(current.invocations),
      delta: invocationsDelta,
      deltaPlaceholder: invocationsDeltaPlaceholder,
      detail: invocationsExplainer.detail,
      info: invocationsExplainer,
    },
    ...(current.hasVerifiableLocPerDollar
      ? [
          {
            key: "loc-per-dollar",
            label:
              LOC_METRIC_DEFINITION[LocMetricDefinitionId.ComponentLinesChanged]
                .label,
            value: formatLocPerDollar(current.locPerDollar),
            delta:
              current.locPerDollar === null
                ? undefined
                : percentDelta(
                    current.locPerDollar,
                    previous?.locPerDollar ?? undefined
                  ),
            detail: `across ${NUMBER_FORMAT.format(current.locPerDollarSampleSize)} ${
              current.locPerDollarSampleSize === 1 ? "component" : "components"
            }`,
            info: {
              what: "Total lines changed per total dollar across these components. Higher is better.",
              how: "A ratio of totals, not an average of each component's rate, so a cheap component cannot swing it. Read it as directional.",
            },
          },
        ]
      : []),
    {
      key: "collaborators",
      label: AUTHORS_CARD.label,
      value: NUMBER_FORMAT.format(current.collaborators),
      delta: percentDelta(current.collaborators, previous?.collaborators),
      detail: "authoring components in view",
      info: AUTHORS_CARD.info,
    },
  ];

  return (
    <SummaryCardRow {...BAND_ROW_PROPS}>
      {cards.map((card) => {
        const commonProps = {
          className: BAND_CARD_CLASS,
          detail: card.detail,
          deltaPlaceholder:
            "deltaPlaceholder" in card ? card.deltaPlaceholder : undefined,
          info: card.info,
          label: card.label,
          value: card.value,
        };
        if (card.delta === undefined) {
          return <MetricCard key={card.key} {...commonProps} />;
        }
        return (
          <MetricCard
            key={card.key}
            {...commonProps}
            delta={card.delta}
            deltaLabel={deltaLabel}
            deltaPolarity={MetricPolarity.HigherIsBetter}
            deltaTreatment={deltaTreatment}
          />
        );
      })}
    </SummaryCardRow>
  );
}

function UnsettledSummaryCards({ failed }: { failed: boolean }) {
  const detail = failed ? UNAVAILABLE_DETAIL : LOADING_DETAIL;
  return (
    <SummaryCardRow busy={!failed} {...BAND_ROW_PROPS}>
      {UNSETTLED_CARDS.map((card) => (
        <MetricCard
          className={BAND_CARD_CLASS}
          detail={detail}
          info={failed ? card.info : undefined}
          key={card.label}
          label={card.label}
          loading={!failed}
          value={null}
          valueUnavailableLabel={KPI_NO_VALUE}
        />
      ))}
    </SummaryCardRow>
  );
}

const { cardClassName: BAND_CARD_CLASS, ...BAND_ROW_PROPS } =
  SUMMARY_CARD_SURFACE_BAND_PROPS;
