import { InsightsScope } from "@closedloop-ai/loops-api/insights";
import { DashboardScopeControl } from "./dashboard-scope-control";

const meta = {
  title: "Composites/Dashboard/Dashboard Scope Control",
  tags: ["stable"],
  component: DashboardScopeControl,
  parameters: { layout: "padded" },
};

export default meta;

export const Available = {
  args: {
    available: true,
    scope: InsightsScope.Me,
    onValueChange: () => undefined,
  },
};

export const Unavailable = {
  args: {
    available: false,
    scope: InsightsScope.Me,
    onValueChange: () => undefined,
  },
};
