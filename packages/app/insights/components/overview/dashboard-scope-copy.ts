import { InsightsScope } from "@closedloop-ai/loops-api/insights";

export const DASHBOARD_SCOPE_LABEL = "Scope";

export const SCOPE_TOGGLE_OPTIONS: { label: string; value: InsightsScope }[] = [
  { label: "Me", value: InsightsScope.Me },
  { label: "Organization", value: InsightsScope.Org },
];
