// @vitest-environment jsdom

import { DocumentType } from "@repo/api/src/types/document";
import type { DocumentCostScope } from "@repo/api/src/types/document-costs";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import type { DocumentListSummary } from "@repo/api/src/types/document-list-summary";
import type { DocumentSummaryParams } from "@repo/api/src/types/document-metric-scope";
import {
  LIST_QUERY_EXPRESSION_VERSION,
  ListFilterOperator,
  type ListQueryExpression,
} from "@repo/api/src/types/list-query-expression";
import { ArtifactCostCardKey } from "@repo/app/artifacts/components/artifact-cost-cards";
import {
  ARTIFACT_COST_PER_ARTIFACT_KEY,
  artifactMetricDefinitions,
  DOCUMENTS_PROTOTYPE_METRICS,
} from "@repo/app/artifacts/components/artifact-list-model";
import { ArtifactSummary } from "@repo/app/artifacts/components/artifact-summary";
import { initialArtifactFilters } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import { ArtifactKind } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { METRIC_CARD_NO_DATA_LABEL } from "@repo/design-system/components/ui/primitives/metric-card";
import { render, screen } from "@testing-library/react";
import type { ComponentProps, Dispatch, SetStateAction } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

type SummaryReads = {
  summary: {
    data: Partial<DocumentListSummary> | undefined;
    isError: boolean;
    isLoading: boolean;
  };
  summaryParams: DocumentSummaryParams[];
  costScopes: (DocumentCostScope | undefined)[];
};

const reads = vi.hoisted<SummaryReads>(() => ({
  summary: {
    data: undefined,
    isError: false,
    isLoading: false,
  },
  summaryParams: [],
  costScopes: [],
}));
vi.mock("@repo/app/documents/hooks/use-documents-summary", () => ({
  useDocumentsSummary: (params: DocumentSummaryParams) => {
    reads.summaryParams.push(params);
    return reads.summary;
  },
}));
vi.mock("@repo/app/documents/hooks/use-documents-costs", () => ({
  useDocumentsCosts: (
    _window: unknown,
    _options: unknown,
    scope: DocumentCostScope | undefined
  ) => {
    reads.costScopes.push(scope);
    return {
      data: undefined,
      error: null,
      isError: false,
      isLoading: false,
    };
  },
}));
vi.mock("@tanstack/react-query", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-query")>()),
  useQueryClient: () => ({}),
}));

const SEARCH_PARAMS = {
  types: [DocumentType.Prd, DocumentType.Feature],
  recencyDays: 7,
};
const CURRENT_USER_ID = "00000000-0000-4000-8000-000000000001";

beforeEach(() => {
  reads.summary = { data: undefined, isError: false, isLoading: false };
  reads.summaryParams = [];
  reads.costScopes = [];
});

describe("ArtifactSummary count under a paged list", () => {
  it("counts a paged list's server total, not the loaded page", () => {
    reads.summary = { data: { total: 90 }, isError: false, isLoading: false };
    renderSummary({ listTotal: 137 });

    expect(countCardValue().textContent).toBe("137");
  });

  it("AC-PR-04 retains an exact first-page total after a later page fails", () => {
    renderSummary({ listTotal: 137, readError: true });

    expect(countCardValue().textContent).toBe("137");
  });

  it("counts the server summary total while the paged total is unread", () => {
    reads.summary = { data: { total: 90 }, isError: false, isLoading: false };
    renderSummary({ listTotal: null });

    expect(countCardValue().textContent).toBe("90");
  });

  it.each([
    ["the first list read", { readLoading: true }],
    ["the summary read", { listTotal: null, isUnsettled: false }],
  ])("ISS-13111 B4 keeps the count skeleton during %s", (_phase, state) => {
    if (_phase === "the summary read") {
      reads.summary = { data: undefined, isError: false, isLoading: true };
    }
    renderSummary(state);

    expect(
      countCardValue().querySelector('[data-slot="skeleton"]')
    ).toBeInTheDocument();
  });

  it("ISS-13111 B4 keeps an unavailable error distinct from loading", () => {
    renderSummary({ listTotal: null, readError: true });

    expect(countCardValue()).toHaveTextContent(METRIC_CARD_NO_DATA_LABEL);
  });

  it("ISS-13111 B4 renders a real settled zero as zero", () => {
    reads.summary = { data: { total: 0 }, isError: false, isLoading: false };
    renderSummary({ listTotal: 0 });

    expect(countCardValue().textContent).toBe("0");
  });

  it("ISS-13669 passes the paged list expression to both metric reads", () => {
    const expression: ListQueryExpression = {
      version: LIST_QUERY_EXPRESSION_VERSION,
      filters: [
        {
          field: DocumentListField.Owner,
          operator: ListFilterOperator.IsAnyOf,
          values: [CURRENT_USER_ID],
        },
      ],
    };
    renderSummary({
      listTotal: 1,
      listQueryRequest: { scope: SEARCH_PARAMS, expression },
    });

    expect(reads.summaryParams).toContainEqual(
      expect.objectContaining({ listQuery: expression })
    );
    expect(reads.costScopes).toContainEqual(
      expect.objectContaining({ listQuery: expression })
    );
  });
});

describe.each([
  ["Documents", ArtifactKind.Document],
  ["Issues", ArtifactKind.Issue],
] as const)("ISS-13707 %s count cards", (_name, artifactKind) => {
  const metrics = artifactMetricDefinitions(artifactKind);
  const countLabels = metrics
    .filter((metric) => !COST_KEYS.includes(metric.key))
    .map((metric) => metric.label);
  const kindRead = () => ({
    artifactKind,
    controller: {
      ...CONTROLLER,
      visibleMetricKeys: new Set(metrics.map((metric) => metric.key)),
    },
    listTotal: null,
    listQueryRequest: { scope: SEARCH_PARAMS, expression: NO_FILTERS },
  });

  it("names the three count cards", () => {
    expect(countLabels).toHaveLength(3);
  });

  it.each([
    ["the summary read", true, {}],
    ["the first list read", false, { readLoading: true }],
    ["an unsettled list", false, { isUnsettled: true }],
  ])(
    "render the skeleton, not No data, while %s is pending",
    (_phase, summaryLoading, props) => {
      reads.summary = {
        data: undefined,
        isError: false,
        isLoading: summaryLoading,
      };
      renderSummary({ ...kindRead(), ...props });

      for (const label of countLabels) {
        expect(cardValue(label)).not.toHaveTextContent(
          METRIC_CARD_NO_DATA_LABEL
        );
        expect(
          cardValue(label).querySelector('[data-slot="skeleton"]')
        ).toBeInTheDocument();
      }
    }
  );

  it("keep the skeleton on the other count cards once the list total arrives", () => {
    reads.summary = { data: undefined, isError: false, isLoading: true };
    renderSummary({ ...kindRead(), listTotal: 137 });

    const [countLabel, ...pendingLabels] = countLabels;
    expect(cardValue(countLabel).textContent).toBe("137");
    for (const label of pendingLabels) {
      expect(
        cardValue(label).querySelector('[data-slot="skeleton"]')
      ).toBeInTheDocument();
    }
  });

  // ISS-14493 IL-19 (team-lead ruling, 2026-11-26): the trend row is held
  // only while the summary read can run.
  it("hold every loading card's trend row while the summary read can run", () => {
    renderSummary({ ...kindRead(), readLoading: true });

    expect(screen.getAllByTestId("metric-card-trend-placeholder")).toHaveLength(
      metrics.length
    );
  });

  it("hold no trend row while the summary read cannot run", () => {
    renderSummary({
      ...kindRead(),
      controller: {
        ...kindRead().controller,
        filters: { ...initialArtifactFilters, mineOnly: true },
      },
      currentUserId: "",
      listQueryRequest: undefined,
      readLoading: true,
    });

    expect(
      cardValue(countLabels[0]).querySelector('[data-slot="skeleton"]')
    ).toBeInTheDocument();
    expect(screen.queryByTestId("metric-card-trend-placeholder")).toBeNull();
  });

  it("render the settled figures without a skeleton", () => {
    reads.summary = {
      data: { total: 12, producedByAgentSessions: 3, updatedInWindow: 5 },
      isError: false,
      isLoading: false,
    };
    renderSummary(kindRead());

    expect(countLabels.map((label) => cardValue(label).textContent)).toEqual([
      "12",
      "3",
      "5",
    ]);
    for (const label of countLabels) {
      expect(
        cardValue(label).querySelector('[data-slot="skeleton"]')
      ).not.toBeInTheDocument();
    }
  });

  it.each([
    ["a failed summary read", { isError: true }, {}],
    ["a failed list read", { isError: false }, { readError: true }],
  ])(
    "render No data without a skeleton after %s",
    (_failure, summary, props) => {
      reads.summary = { data: undefined, isLoading: false, ...summary };
      renderSummary({ ...kindRead(), ...props });

      for (const label of countLabels) {
        expect(cardValue(label)).toHaveTextContent(METRIC_CARD_NO_DATA_LABEL);
        expect(
          cardValue(label).querySelector('[data-slot="skeleton"]')
        ).not.toBeInTheDocument();
      }
    }
  );
});

function renderSummary(
  overrides: Partial<ComponentProps<typeof ArtifactSummary>> = {}
) {
  return render(
    <ArtifactSummary
      controller={CONTROLLER}
      currentUserId={CURRENT_USER_ID}
      isUnsettled={false}
      readError={false}
      readLoading={false}
      searchParams={SEARCH_PARAMS}
      {...overrides}
    />
  );
}

type SummaryController = ComponentProps<typeof ArtifactSummary>["controller"];

const NO_EXTENSION_COLUMNS: SummaryController["extensionColumns"] = [];
const setRange: Dispatch<SetStateAction<string>> = () => undefined;
const CONTROLLER: SummaryController = {
  filters: initialArtifactFilters,
  dateDimension: { present: true, range: "7d", setRange },
  customFieldFilters: {},
  extensionFilters: {},
  extensionColumns: NO_EXTENSION_COLUMNS,
  visibleMetricKeys: new Set(
    DOCUMENTS_PROTOTYPE_METRICS.map((metric) => metric.key)
  ),
};

const NO_FILTERS: ListQueryExpression = {
  version: LIST_QUERY_EXPRESSION_VERSION,
  filters: [],
};
// ISS-14621: the per-artifact ratio is a cost card, not a count card.
const COST_KEYS: readonly string[] = [
  ...Object.values(ArtifactCostCardKey),
  ARTIFACT_COST_PER_ARTIFACT_KEY,
];

function countCardValue(): HTMLElement {
  return cardValue(DOCUMENTS_PROTOTYPE_METRICS[0].label);
}

function cardValue(label: string): HTMLElement {
  const title = screen
    .getByText(label)
    .closest('[data-slot="card"]')
    ?.querySelector<HTMLElement>('[data-slot="card-title"]');
  if (!title) {
    throw new Error(`${label} card value is not mounted`);
  }
  return title;
}
