import {
  LOC_PER_DOLLAR_LABEL,
  SESSION_DETAIL_LOC_PER_DOLLAR_DENOMINATOR,
  SESSION_DETAIL_LOC_PER_DOLLAR_POPULATION,
} from "../utils/loc-per-dollar.ts";
import {
  COMPONENT_LOC_PER_DOLLAR_DENOMINATOR,
  COMPONENT_LOC_PER_DOLLAR_NUMERATOR,
  COMPONENT_LOC_PER_DOLLAR_POPULATION,
} from "./agent-component.ts";
import { BRANCH_METRIC_DICTIONARY, BranchMetricId } from "./branch-metrics.ts";
import {
  CANONICAL_METRIC_LABEL,
  CanonicalMetric,
} from "./canonical-metric-vocabulary.ts";
import {
  MERGED_LOC_PER_DOLLAR_DENOMINATOR,
  MERGED_LOC_PER_DOLLAR_DETAIL_WITHOUT_BASIS,
  MERGED_LOC_PER_DOLLAR_NUMERATOR,
} from "./merged-loc-per-dollar-basis.ts";
import {
  NumeratorProvider,
  perDollarUnitLabelFor,
} from "./numerator-provider.ts";

export const LocMetricDefinitionId = {
  SessionMergedLoc: "session_merged_loc",
  SessionDetailMergedLoc: "session_detail_merged_loc",
  ComponentLinesChanged: "component_lines_changed",
  BranchListPublicationLoc: "branch_list_publication_loc",
  BranchDetailPublicationLoc: "branch_detail_publication_loc",
  BranchCanonicalPublicationLoc: "branch_canonical_publication_loc",
  BranchPushedLoc: "branch_pushed_loc",
} as const;
export type LocMetricDefinitionId =
  (typeof LocMetricDefinitionId)[keyof typeof LocMetricDefinitionId];

export type LocMetricDefinition = {
  id: LocMetricDefinitionId;
  label: string;
  canonicalLabel: string;
  unitLabel: string;
  numerator: string;
  denominator: string;
  population: string;
};

const BRANCH_LIST = BRANCH_METRIC_DICTIONARY[BranchMetricId.ListLocPerDollar];
const BRANCH_DETAIL =
  BRANCH_METRIC_DICTIONARY[BranchMetricId.DetailLocPerDollar];
const BRANCH_CANONICAL =
  BRANCH_METRIC_DICTIONARY[BranchMetricId.CanonicalLocPerDollar];
const BRANCH_PUSHED =
  BRANCH_METRIC_DICTIONARY[BranchMetricId.PushedLocPerDollar];

const LOC_UNIT_LABEL = perDollarUnitLabelFor(NumeratorProvider.Loc);

export const LOC_METRIC_DEFINITION = {
  [LocMetricDefinitionId.SessionMergedLoc]: {
    id: LocMetricDefinitionId.SessionMergedLoc,
    label: LOC_PER_DOLLAR_LABEL,
    canonicalLabel: CANONICAL_METRIC_LABEL[CanonicalMetric.MergedLocPerDollar],
    unitLabel: LOC_UNIT_LABEL,
    numerator: MERGED_LOC_PER_DOLLAR_NUMERATOR,
    denominator: MERGED_LOC_PER_DOLLAR_DENOMINATOR,
    population: MERGED_LOC_PER_DOLLAR_DETAIL_WITHOUT_BASIS,
  },
  [LocMetricDefinitionId.SessionDetailMergedLoc]: {
    id: LocMetricDefinitionId.SessionDetailMergedLoc,
    label: LOC_PER_DOLLAR_LABEL,
    canonicalLabel: CANONICAL_METRIC_LABEL[CanonicalMetric.MergedLocPerDollar],
    unitLabel: LOC_UNIT_LABEL,
    numerator: MERGED_LOC_PER_DOLLAR_NUMERATOR,
    denominator: SESSION_DETAIL_LOC_PER_DOLLAR_DENOMINATOR,
    population: SESSION_DETAIL_LOC_PER_DOLLAR_POPULATION,
  },
  [LocMetricDefinitionId.ComponentLinesChanged]: {
    id: LocMetricDefinitionId.ComponentLinesChanged,
    label: LOC_PER_DOLLAR_LABEL,
    canonicalLabel: LOC_PER_DOLLAR_LABEL,
    unitLabel: LOC_UNIT_LABEL,
    numerator: COMPONENT_LOC_PER_DOLLAR_NUMERATOR,
    denominator: COMPONENT_LOC_PER_DOLLAR_DENOMINATOR,
    population: COMPONENT_LOC_PER_DOLLAR_POPULATION,
  },
  [LocMetricDefinitionId.BranchListPublicationLoc]: {
    id: LocMetricDefinitionId.BranchListPublicationLoc,
    label: BRANCH_LIST.label,
    canonicalLabel: CANONICAL_METRIC_LABEL[CanonicalMetric.PushedLocPerDollar],
    unitLabel: LOC_UNIT_LABEL,
    numerator: BRANCH_LIST.numerator,
    denominator: BRANCH_LIST.denominator,
    population: BRANCH_LIST.population,
  },
  [LocMetricDefinitionId.BranchDetailPublicationLoc]: {
    id: LocMetricDefinitionId.BranchDetailPublicationLoc,
    label: BRANCH_DETAIL.label,
    canonicalLabel: CANONICAL_METRIC_LABEL[CanonicalMetric.PushedLocPerDollar],
    unitLabel: LOC_UNIT_LABEL,
    numerator: BRANCH_DETAIL.numerator,
    denominator: BRANCH_DETAIL.denominator,
    population: BRANCH_DETAIL.population,
  },
  [LocMetricDefinitionId.BranchCanonicalPublicationLoc]: {
    id: LocMetricDefinitionId.BranchCanonicalPublicationLoc,
    label: BRANCH_CANONICAL.label,
    canonicalLabel: CANONICAL_METRIC_LABEL[CanonicalMetric.PushedLocPerDollar],
    unitLabel: LOC_UNIT_LABEL,
    numerator: BRANCH_CANONICAL.numerator,
    denominator: BRANCH_CANONICAL.denominator,
    population: BRANCH_CANONICAL.population,
  },
  [LocMetricDefinitionId.BranchPushedLoc]: {
    id: LocMetricDefinitionId.BranchPushedLoc,
    label: BRANCH_PUSHED.label,
    canonicalLabel: BRANCH_PUSHED.label,
    unitLabel: LOC_UNIT_LABEL,
    numerator: BRANCH_PUSHED.numerator,
    denominator: BRANCH_PUSHED.denominator,
    population: BRANCH_PUSHED.population,
  },
} as const satisfies Record<LocMetricDefinitionId, LocMetricDefinition>;

export function locMetricDefinition(
  id: LocMetricDefinitionId
): LocMetricDefinition {
  return LOC_METRIC_DEFINITION[id];
}
