"use client";

import type { DocumentListSummary } from "@repo/api/src/types/document-list-summary";
import {
  SUMMARY_CARD_SURFACE_BAND_PROPS,
  SummaryCardRow,
} from "@repo/app/shared/components/summary-card-row";
import { SummaryMetricsLoadingRow } from "@repo/app/shared/components/summary-metrics-loading-row";
import { KPI_NO_VALUE } from "@repo/app/shared/lib/format-utils";
import { LIST_SUMMARY_LOADING_DETAIL } from "@repo/app/shared/lib/list-summary-loading-detail";
import { CardDensity } from "@repo/design-system/components/ui/card-density";
import { MetricCard } from "@repo/design-system/components/ui/primitives/metric-card";
import type { ReactNode } from "react";
import {
  buildDocumentsSummaryCards,
  buildUnavailableDocumentsSummaryCards,
  DOCUMENTS_SUMMARY_CARD_IDS,
  DOCUMENTS_SUMMARY_CARD_INFO,
  DOCUMENTS_SUMMARY_CARD_LABELS,
  DOCUMENTS_SUMMARY_UNAVAILABLE_DETAILS,
  type DocumentsSummaryCard,
  DocumentsSummaryUnavailableReason,
} from "../lib/documents-summary-cards";

export const DOCUMENTS_SUMMARY_REGION_LABEL = "Documents summary";

export function DocumentsSummaryCards({
  className,
  isLoading,
  summary,
  unavailableReason,
}: {
  className?: string;
  isLoading: boolean;
  summary: DocumentListSummary | undefined;
  unavailableReason: DocumentsSummaryUnavailableReason | undefined;
}) {
  return (
    <section aria-label={DOCUMENTS_SUMMARY_REGION_LABEL} className={className}>
      {renderDocumentsSummaryRow({
        isLoading,
        summary,
        unavailableReason,
      })}
    </section>
  );
}

function renderDocumentsSummaryRow({
  isLoading,
  summary,
  unavailableReason,
}: {
  isLoading: boolean;
  summary: DocumentListSummary | undefined;
  unavailableReason: DocumentsSummaryUnavailableReason | undefined;
}): ReactNode {
  if (isLoading && unavailableReason === undefined) {
    return (
      <SummaryMetricsLoadingRow
        {...SUMMARY_CARD_SURFACE_BAND_PROPS}
        cards={DOCUMENTS_SUMMARY_CARD_IDS.map((id) => ({
          key: id,
          label: DOCUMENTS_SUMMARY_CARD_LABELS[id],
          info: DOCUMENTS_SUMMARY_CARD_INFO[id],
        }))}
        loadingDetail={LIST_SUMMARY_LOADING_DETAIL}
      />
    );
  }
  return (
    <SummaryCardRow {...BAND_ROW_PROPS} density={CardDensity.Compact}>
      {resolveDocumentsSummaryCards({
        summary,
        unavailableReason,
      }).map((card) => (
        <MetricCard
          className={BAND_CARD_CLASS}
          detail={card.detail}
          info={card.info}
          key={card.id}
          label={card.label}
          value={card.value}
          valueUnavailableLabel={KPI_NO_VALUE}
        />
      ))}
    </SummaryCardRow>
  );
}

function resolveDocumentsSummaryCards({
  summary,
  unavailableReason,
}: {
  summary: DocumentListSummary | undefined;
  unavailableReason: DocumentsSummaryUnavailableReason | undefined;
}): readonly DocumentsSummaryCard[] {
  if (summary !== undefined && unavailableReason === undefined) {
    return buildDocumentsSummaryCards(summary);
  }
  return buildUnavailableDocumentsSummaryCards(
    DOCUMENTS_SUMMARY_UNAVAILABLE_DETAILS[
      unavailableReason ?? DocumentsSummaryUnavailableReason.ReadFailed
    ]
  );
}

const { cardClassName: BAND_CARD_CLASS, ...BAND_ROW_PROPS } =
  SUMMARY_CARD_SURFACE_BAND_PROPS;
