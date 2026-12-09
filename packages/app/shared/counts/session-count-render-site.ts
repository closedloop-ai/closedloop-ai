import {
  SESSION_COUNT_SITE,
  type SessionCountSite,
} from "./session-count-population-reconciliation";

export const SESSION_COUNT_SITE_DECLARING_MODULES: Record<
  SessionCountSite,
  readonly string[]
> = {
  [SESSION_COUNT_SITE.SessionsListFooterOrg]: [
    "apps/app/components/agent-sessions/sessions-list-v2-host.tsx",
  ],
  [SESSION_COUNT_SITE.SessionsListFooterThisDevice]: [
    "apps/desktop/src/renderer/components/sessions/sessions-v2-view.tsx",
  ],
  [SESSION_COUNT_SITE.DashboardKpiTileOrg]: [
    "packages/app/insights/components/insights-data-source-provider.tsx",
  ],
  [SESSION_COUNT_SITE.DashboardKpiTileThisDevice]: [
    "apps/desktop/src/renderer/components/insights/desktop-insights-provider.tsx",
  ],
};
