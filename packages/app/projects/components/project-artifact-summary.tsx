"use client";

import type { DocumentCostScope } from "@repo/api/src/types/document-costs";
import { DOCUMENT_SUMMARY_WINDOW_DAYS } from "@repo/api/src/types/document-list-summary";
import type { ProjectWithDetails } from "@repo/api/src/types/project";
import {
  type ProjectArtifactBoardFilters,
  projectArtifactBoardFilterSearch,
} from "@repo/api/src/types/project-artifact-board-page";
import { TreeTruncationReason } from "@repo/api/src/types/project-tree";
import { resolveCompletionDisplay } from "@repo/design-system/lib/completion-percentage";
import { ArtifactBar } from "../../artifacts/components/artifact-bar";
import {
  type ArtifactCostCard,
  ArtifactCostCardKey,
  type ArtifactCostReadPhase,
  artifactCostCards,
  artifactCostReadPhase,
  artifactSessionCost,
  artifactSessionCostCard,
} from "../../artifacts/components/artifact-cost-cards";
import {
  ARTIFACT_COST_PER_ARTIFACT_KEY,
  artifactMetricDefinitions,
} from "../../artifacts/components/artifact-list-model";
import { useDocumentsCosts } from "../../documents/hooks/use-documents-costs";
import { useDocumentsSummary } from "../../documents/hooks/use-documents-summary";
import { GenericArtifactKind } from "../../shared/components/generic-artifact-surface/generic-artifact-status";
import type { GenericArtifact } from "../../shared/components/generic-artifact-surface/preview/fixtures";
import { FeatureFlagged } from "../../shared/feature-flags/feature-flagged";
import { useFeatureFlagEnabledOptional } from "../../shared/feature-flags/use-feature-flag-enabled";
import { ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY } from "../../shared/lib/feature-flags";
import { formatCostPreciseOrDash } from "../../shared/lib/format-utils";
import { matchingTotalCardFields } from "../../shared/lib/matching-total";
import {
  SESSION_COST_UNAVAILABLE,
  sessionCostPerArtifact,
} from "../../shared/lib/session-cost";
import { ATTRIBUTED_SESSION_COST_LABEL } from "../../shared/lib/session-cost-labels";
import {
  type ProjectBoardListToolbar,
  useProjectBoardListFilters,
} from "../lib/project-artifact-board-list-filters";
import {
  isDocumentOnlyProjectCategory,
  type ProjectArtifactCategory,
  projectArtifactMatchingTotal,
} from "../lib/project-artifact-matching-total";
import {
  type ProjectArtifactReadModel,
  projectArtifactHierarchyComplete,
} from "../lib/project-artifact-read-model";
import {
  formatProjectCompletionSummary,
  PROJECT_COMPLETION_EMPTY_SUMMARY,
} from "../lib/project-constants";
import { projectTabLabel } from "./project-tabs-toggle";

const UPDATED_WINDOW_MINUTES = DOCUMENT_SUMMARY_WINDOW_DAYS * 24 * 60;
const issuesMetrics = artifactMetricDefinitions(GenericArtifactKind.Issue);
export const PROJECT_ARTIFACT_METRICS = [
  {
    key: "project-completion",
    label: "Project completion",
    info: {
      what: "Project completion",
      how: "",
    },
  },
  {
    key: "artifact-count",
    label: "Artifacts",
    info: {
      what: "Artifacts currently included in this project view.",
      how: "Counted from project artifacts matching the active collection filters.",
    },
  },
  {
    ...issuesMetrics[1],
    key: ArtifactCostCardKey.Total,
    // ISS-14615: the shared session cost card's artifact-view label.
    label: ATTRIBUTED_SESSION_COST_LABEL,
    info: {
      // Marisol Ashgrove, 2026-11-30 (#10234 copy ruling): supersedes ISS-13833.
      what: "Session cost attributed to matching artifacts",
      how: "Sums API charges and estimated subscription usage across the sessions linked to each artifact in this view.",
    },
  },
  // ISS-14621: the same metric as the Issues and Documents ratio card.
  issuesMetrics[2],
  { ...issuesMetrics[4], key: "metric-five" },
] as const;

type ProjectArtifactSummaryProps = {
  category?: ProjectArtifactCategory;
  project: ProjectWithDetails;
  model: ProjectArtifactReadModel;
  matchingArtifacts: readonly GenericArtifact[];

  filterScope: DocumentCostScope | undefined;

  filtersActive: boolean;
  /**
   * ISS-14615: the toolbar as the board reads it, which prices a filtered All
   * Artifacts view's matching branches beside its documents.
   */
  listToolbar: ProjectBoardListToolbar;
  visibleMetricKeys: ReadonlySet<string>;
  loading: boolean;
  failed: boolean;
};

export function ProjectArtifactSummary(props: ProjectArtifactSummaryProps) {
  return (
    <FeatureFlagged flag={ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY}>
      <ProjectArtifactSummaryBand {...props} />
    </FeatureFlagged>
  );
}

function ProjectArtifactSummaryBand({
  category = "all",
  project,
  model,
  matchingArtifacts,
  filterScope,
  filtersActive,
  listToolbar,
  visibleMetricKeys,
  loading,
  failed,
}: ProjectArtifactSummaryProps) {
  const incomplete = Boolean(model.truncation) || loading || failed;
  // A model that can omit children cannot establish the full updated count.
  const treeComplete = projectArtifactHierarchyComplete(model);
  /**
   * ISS-13831 (operator ruling, Cosimo Corrigan, 2026-11-16): "Send the
   * predicate with the selected filter arguments... No IDs sent to the server,
   * no loss of functionality."
   *
   * An unfiltered project prices every artifact kind it holds, which is what
   * `allArtifactTypes` means and the only thing the scope's refinement admits
   * beside `projectId`. A FILTERED All Artifacts view prices every kind its
   * list filters match (ISS-14615); a filtered typed tab prices the documents
   * `filterScope` selects.
   */
  const listFilters = useProjectBoardListFilters(listToolbar);
  const costScope = costPredicate({
    category,
    filterScope,
    filtersActive,
    listFilters,
    projectId: project.id,
  });
  const matchingTotal = useProjectMatchingTotal({
    category,
    costScope,
    failed,
    filtersActive,
    loading,
    matchingCount: matchingArtifacts.length,
    model,
    // ISS-14621: the ratio card divides by this same total.
    enabled:
      visibleMetricKeys.has("artifact-count") ||
      visibleMetricKeys.has(ARTIFACT_COST_PER_ARTIFACT_KEY),
  });
  const hasOtherTruncation =
    model.truncation !== undefined &&
    (!model.rootNextCursor ||
      model.truncation.reasons.some(
        (reason) => reason !== TreeTruncationReason.AnchorCap
      ));
  // An ordinary root page limits only rendered rows. The server prices the
  // entire cohort using the predicate independently of the loaded rows.
  const costsUnavailable =
    loading || failed || hasOtherTruncation || costScope === undefined;

  const costs = useDocumentsCosts(
    {},
    {
      enabled:
        !costsUnavailable &&
        (visibleMetricKeys.has(ArtifactCostCardKey.Total) ||
          visibleMetricKeys.has(ARTIFACT_COST_PER_ARTIFACT_KEY)),
    },
    costScope
  );
  const costPhase = projectCostReadPhase({
    costs,
    costsUnavailable,
    failed,
    loading,
  });
  const costCards =
    costPhase === undefined
      ? undefined
      : artifactCostCards(costPhase, costs.data);
  // ISS-14621: a cohort this band cannot price (`costPhase` undefined) keeps
  // the bare dash, as the cost cards beside it do.
  const costPerArtifact =
    costPhase === undefined
      ? SESSION_COST_UNAVAILABLE
      : sessionCostPerArtifact(
          artifactSessionCost(costPhase, costs.data),
          matchingTotal
        );
  const costCardByMetric: Record<string, ArtifactCostCard | undefined> = {
    [ArtifactCostCardKey.Total]: costCards?.[ArtifactCostCardKey.Total],
    [ARTIFACT_COST_PER_ARTIFACT_KEY]: artifactSessionCostCard(costPerArtifact),
  };
  const values: Record<string, string | number | null> = {
    "project-completion": project.completionPopulationEmpty
      ? null
      : `${resolveCompletionDisplay(project.completionPercentage).percentage}%`,
    [ArtifactCostCardKey.Total]: formatCostPreciseOrDash(null),
    [ARTIFACT_COST_PER_ARTIFACT_KEY]: null,
    "metric-five":
      incomplete || !treeComplete
        ? null
        : matchingArtifacts.filter(
            (row) => row.updatedAgoMinutes <= UPDATED_WINDOW_MINUTES
          ).length,
  };
  return (
    <ArtifactBar
      loading={loading && !failed}
      metrics={PROJECT_ARTIFACT_METRICS.map((metric) => ({
        ...metric,
        ...(metric.key === "project-completion"
          ? {
              info: {
                ...metric.info,
                how: project.completionPopulationEmpty
                  ? PROJECT_COMPLETION_EMPTY_SUMMARY
                  : formatProjectCompletionSummary(
                      project.completionPercentage
                    ),
              },
            }
          : {}),
        value: values[metric.key] ?? null,
        ...costCardByMetric[metric.key],
        ...(metric.key === "artifact-count"
          ? {
              label: projectMatchingTotalLabel(category, metric.label),
              ...matchingTotalCardFields(matchingTotal),
            }
          : {}),
      }))}
      visibleMetricKeys={visibleMetricKeys}
    />
  );
}

function projectCostReadPhase({
  costs,
  costsUnavailable,
  failed,
  loading,
}: {
  costs: { data?: unknown; isError: boolean; isLoading: boolean };
  costsUnavailable: boolean;
  failed: boolean;
  loading: boolean;
}): ArtifactCostReadPhase | undefined {
  if (!(loading || failed) && costsUnavailable) {
    return undefined;
  }
  return artifactCostReadPhase({
    costs,
    isUnsettled: false,
    readError: failed,
    readLoading: loading,
  });
}

function costPredicate({
  category,
  filterScope,
  filtersActive,
  listFilters,
  projectId,
}: {
  category: ProjectArtifactCategory;
  filterScope: DocumentCostScope | undefined;
  /** The toolbar narrows the view (the category tab alone does not). */
  filtersActive: boolean;
  listFilters: ProjectArtifactBoardFilters | undefined;
  projectId: string;
}): DocumentCostScope | undefined {
  if (category === "all") {
    return filtersActive
      ? projectListFilterPredicate(listFilters, projectId)
      : { allArtifactTypes: true, projectId };
  }
  // ISS-14615: "Extend it for branches and mixed project filters, including
  // Branches type selection." An unfiltered Branches tab prices the project's
  // branches; a filtered one has no predicate the scope can express.
  if (category === "branches") {
    return filtersActive ? undefined : { branchesOnly: true, projectId };
  }
  return filterScope ? { ...filterScope, projectId } : undefined;
}

export function ProjectArtifactSummaryLoading() {
  const summaryEnabled = useFeatureFlagEnabledOptional(
    ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY
  );
  if (!summaryEnabled) {
    return null;
  }
  return (
    <ArtifactBar
      metrics={PROJECT_ARTIFACT_METRICS.map((metric) => ({
        ...metric,
        loading: true,
        value: null,
      }))}
      visibleMetricKeys={PROJECT_ARTIFACT_METRIC_KEYS}
    />
  );
}

const PROJECT_ARTIFACT_METRIC_KEYS: ReadonlySet<string> = new Set(
  PROJECT_ARTIFACT_METRICS.map((metric) => metric.key)
);

function projectMatchingTotalLabel(
  category: ProjectArtifactCategory,
  mixedLabel: string
): string {
  return category === "all" ? mixedLabel : projectTabLabel(category);
}

function useProjectMatchingTotal({
  category,
  costScope,
  enabled,
  failed,
  filtersActive,
  loading,
  matchingCount,
  model,
}: {
  category: ProjectArtifactCategory;
  costScope: DocumentCostScope | undefined;
  enabled: boolean;
  failed: boolean;
  filtersActive: boolean;
  loading: boolean;
  matchingCount: number;
  model: ProjectArtifactReadModel;
}) {
  const bounded =
    Boolean(model.truncation) || !projectArtifactHierarchyComplete(model);
  const summaryScope =
    filtersActive &&
    isDocumentOnlyProjectCategory(category) &&
    costScope &&
    !costScope.allArtifactTypes
      ? costScope
      : undefined;
  const summary = useDocumentsSummary(summaryScope ?? {}, {
    enabled:
      enabled && bounded && !(loading || failed) && summaryScope !== undefined,
  });
  return projectArtifactMatchingTotal({
    category,
    failed,
    filtersActive,
    loading,
    matchingCount,
    model,
    summary: summaryScope ? summary : undefined,
  });
}

/**
 * ISS-14621: the Project band's retired total key widens to the total and the
 * per-artifact card, as `ARTIFACT_LEGACY_METRIC_ALIASES` does on Documents and
 * Issues.
 */
export const PROJECT_ARTIFACT_LEGACY_METRIC_ALIASES: Readonly<
  Record<string, readonly string[]>
> = {
  "estimated-total-cost": [
    ArtifactCostCardKey.Total,
    ARTIFACT_COST_PER_ARTIFACT_KEY,
  ],
};

/**
 * ISS-14615: a filtered All Artifacts view prices every kind its filters
 * match, branches included, as its matching total counts them. The related
 * sessions filter has no cost predicate, so it keeps the bare dash.
 */
function projectListFilterPredicate(
  listFilters: ProjectArtifactBoardFilters | undefined,
  projectId: string
): DocumentCostScope | undefined {
  if (!listFilters || (listFilters.relatedSessionIds?.length ?? 0) > 0) {
    return undefined;
  }
  return {
    projectId,
    projectListFilters: projectArtifactBoardFilterSearch(listFilters),
  };
}
