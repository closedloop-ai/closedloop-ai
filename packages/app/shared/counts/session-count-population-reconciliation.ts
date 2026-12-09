import { InsightsScope } from "@repo/api/src/types/insights";
import {
  SESSION_COUNT_POPULATION,
  SESSION_COUNT_POPULATION_SCOPE,
  type SessionCountPopulation,
  type SessionCountPopulationScope,
} from "./session-count-population";

export const SESSION_COUNT_MODELED_READ = {
  facetSelection: "empty",
  orgAggregationScope: InsightsScope.Org,
} as const;

export const SESSION_COUNT_SITE = {
  SessionsListFooterOrg: "sessionsListFooterOrg",
  SessionsListFooterThisDevice: "sessionsListFooterThisDevice",
  DashboardKpiTileOrg: "dashboardKpiTileOrg",
  DashboardKpiTileThisDevice: "dashboardKpiTileThisDevice",
} as const;
export type SessionCountSite =
  (typeof SESSION_COUNT_SITE)[keyof typeof SESSION_COUNT_SITE];

export const SESSION_COUNT_SITE_POPULATION: Record<
  SessionCountSite,
  SessionCountPopulation
> = {
  [SESSION_COUNT_SITE.SessionsListFooterOrg]:
    SESSION_COUNT_POPULATION.SessionsInWindowOrg,
  [SESSION_COUNT_SITE.SessionsListFooterThisDevice]:
    SESSION_COUNT_POPULATION.SessionsInWindowThisDevice,
  [SESSION_COUNT_SITE.DashboardKpiTileOrg]:
    SESSION_COUNT_POPULATION.SessionsInWindowOrg,
  [SESSION_COUNT_SITE.DashboardKpiTileThisDevice]:
    SESSION_COUNT_POPULATION.SessionsInWindowThisDevice,
};

export const SESSION_COUNT_RECONCILIATION = {
  Reconciles: "reconciles",
  IntentionallyDiffers: "intentionallyDiffers",
} as const;
export type SessionCountReconciliation =
  (typeof SESSION_COUNT_RECONCILIATION)[keyof typeof SESSION_COUNT_RECONCILIATION];

export const SESSION_COUNT_SCOPE_AXES = [
  "unit",
  "owner",
  "device",
  "workspace",
  "time",
  "dateBasis",
] as const;
export type SessionCountScopeAxis = (typeof SESSION_COUNT_SCOPE_AXES)[number];

export const SESSION_COUNT_SCOPE_AXIS_COVERAGE: {
  [K in keyof SessionCountPopulationScope]: Extract<SessionCountScopeAxis, K>;
} = {
  unit: "unit",
  owner: "owner",
  device: "device",
  workspace: "workspace",
  time: "time",
  dateBasis: "dateBasis",
};

export const ALL_SESSION_COUNT_SITES: readonly SessionCountSite[] =
  Object.values(SESSION_COUNT_SITE);

export const differingScopeAxes = (
  left: SessionCountPopulation,
  right: SessionCountPopulation
): readonly SessionCountScopeAxis[] => {
  const leftScope = SESSION_COUNT_POPULATION_SCOPE[left];
  const rightScope = SESSION_COUNT_POPULATION_SCOPE[right];
  return SESSION_COUNT_SCOPE_AXES.filter(
    (axis) => leftScope[axis] !== rightScope[axis]
  );
};

export const reconcileSessionCountSites = (
  left: SessionCountSite,
  right: SessionCountSite
): SessionCountReconciliation =>
  SESSION_COUNT_SITE_POPULATION[left] === SESSION_COUNT_SITE_POPULATION[right]
    ? SESSION_COUNT_RECONCILIATION.Reconciles
    : SESSION_COUNT_RECONCILIATION.IntentionallyDiffers;
