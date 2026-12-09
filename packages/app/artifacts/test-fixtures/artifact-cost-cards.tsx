import { DocumentType } from "@repo/api/src/types/document";
import type { DocumentCostsResponse } from "@repo/api/src/types/document-costs";
import { ArtifactCostCardKey } from "@repo/app/artifacts/components/artifact-cost-cards";
import {
  ARTIFACT_COST_PER_ARTIFACT_KEY,
  DOCUMENTS_PROTOTYPE_METRICS,
} from "@repo/app/artifacts/components/artifact-list-model";
import { ArtifactSummary } from "@repo/app/artifacts/components/artifact-summary";
import { initialArtifactFilters } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import type { ArtifactListShellController } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-content";
import { KPI_NO_VALUE } from "@repo/app/shared/lib/format-utils";
import { createWrapper } from "@repo/app/shared/test-utils";
import {
  type RenderResult,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ComponentProps, Dispatch, SetStateAction } from "react";

export const DOCUMENT_COSTS_FIXTURES = {
  complete: {
    artifacts: [],
    coverage: {
      documentCount: 3,
      measuredDocumentCount: 3,
      unknownDocumentCount: 0,
    },
    totalEstimatedCost: 4.5,
    medianEstimatedCost: 1.25,
  },
  partial: {
    artifacts: [],
    coverage: {
      documentCount: 1204,
      measuredDocumentCount: 1203,
      unknownDocumentCount: 1,
    },
    measuredSubsetTotalEstimatedCost: 3.5,
    measuredSubsetMedianEstimatedCost: 0.75,
  },
  measuredZero: {
    artifacts: [],
    coverage: {
      documentCount: 2,
      measuredDocumentCount: 2,
      unknownDocumentCount: 0,
    },
    totalEstimatedCost: 0,
    medianEstimatedCost: 0,
  },
  allUnknown: {
    artifacts: [],
    coverage: {
      documentCount: 2,
      measuredDocumentCount: 0,
      unknownDocumentCount: 2,
    },
  },
} satisfies Record<string, DocumentCostsResponse>;

export const DOCUMENT_COST_CARD_LABELS = {
  total: costCardLabel(ArtifactCostCardKey.Total),
};

export const DOCUMENT_COST_CARD_CASES: readonly {
  name: string;
  body: DocumentCostsResponse;
  total: string;
  caption?: string;
}[] = [
  {
    name: "full population",
    body: DOCUMENT_COSTS_FIXTURES.complete,
    total: "$4.50",
  },
  {
    name: "partial coverage",
    body: DOCUMENT_COSTS_FIXTURES.partial,
    total: "$3.50",
    caption: "Known for 1,203 of 1,204 in this view",
  },
  {
    name: "measured zero",
    body: DOCUMENT_COSTS_FIXTURES.measuredZero,
    total: "$0.00",
  },
  {
    name: "all unknown",
    body: DOCUMENT_COSTS_FIXTURES.allUnknown,
    total: KPI_NO_VALUE,
  },
];

export function mountDocumentCostCards(
  props: Partial<ComponentProps<typeof ArtifactSummary>> = {},
  range = "30d"
): RenderResult {
  return render(
    <ArtifactSummary
      controller={costCardController(range)}
      currentUserId="user-1"
      isUnsettled={false}
      readError={false}
      readLoading={false}
      searchParams={{ types: [DocumentType.Prd, DocumentType.Doc] }}
      {...props}
    />,
    { wrapper: createWrapper() }
  );
}

export const DOCUMENT_COST_CARDS_SUMMARY = {
  total: 3,
  producedByAgentSessions: 1,
  updatedInWindow: 2,
  neverEdited: 0,
  windowDays: 7,
};

export function documentCostCard(label: string): HTMLElement {
  const element = screen.getByText(label).closest('[data-slot="card"]');
  if (!(element instanceof HTMLElement)) {
    throw new Error(`no card labelled ${label}`);
  }
  return element;
}

export async function settledDocumentCostCard(
  label: string
): Promise<HTMLElement> {
  await waitFor(() => {
    if (documentCostCard(label).querySelector('[data-slot="skeleton"]')) {
      throw new Error(`${label} is still loading`);
    }
  });
  return documentCostCard(label);
}

export function hasCostCardSkeleton(label: string): boolean {
  return (
    documentCostCard(label).querySelector('[data-slot="skeleton"]') !== null
  );
}

function costCardController(range: string): ArtifactListShellController {
  const setRange: Dispatch<SetStateAction<string>> = () => undefined;
  return {
    filters: initialArtifactFilters,
    dateDimension: { present: true, range, setRange },
    customFieldFilters: {},
    extensionFilters: {},
    extensionColumns: NO_EXTENSION_COLUMNS,
    visibleMetricKeys: new Set([
      "documents",
      ArtifactCostCardKey.Total,
      ARTIFACT_COST_PER_ARTIFACT_KEY,
    ]),
  } as ArtifactListShellController;
}

function costCardLabel(key: ArtifactCostCardKey): string {
  const metric = DOCUMENTS_PROTOTYPE_METRICS.find(
    (candidate) => candidate.key === key
  );
  if (!metric) {
    throw new Error(`no cost metric ${key}`);
  }
  return metric.label;
}

const NO_EXTENSION_COLUMNS: ArtifactListShellController["extensionColumns"] =
  [];
