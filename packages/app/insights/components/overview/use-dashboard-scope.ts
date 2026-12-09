"use client";

import { InsightsScope } from "@closedloop-ai/loops-api/insights";
import { useCallback, useState } from "react";

export type DashboardScope = {
  scope: InsightsScope;
  orgScopeAvailable: boolean;
  setScope: (value: string) => void;
};

export function useDashboardScope(
  availableScopes: readonly InsightsScope[],
  defaultScope: InsightsScope = InsightsScope.Me
): DashboardScope {
  const orgScopeAvailable = availableScopes.includes(InsightsScope.Org);
  const [selectedScope, setSelectedScope] =
    useState<InsightsScope>(defaultScope);
  const scope = orgScopeAvailable ? selectedScope : InsightsScope.Me;
  const setScope = useCallback((value: string) => {
    setSelectedScope(
      value === InsightsScope.Org ? InsightsScope.Org : InsightsScope.Me
    );
  }, []);
  return { scope, orgScopeAvailable, setScope };
}
