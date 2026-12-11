import { contractHarness } from "@repo/app/shared/remembered-view/testing/contract-harness";
import { useCallback } from "react";
import {
  projectsDateRangePersistKey,
  projectsDateRangeView,
  useProjectsDateRangeView,
} from "../hooks/use-projects-date-range";
import { projectsRememberedViewHost } from "../lib/projects-remembered-view";

const TEAM_ID = "team-contract";

export const PROJECTS_DATE_RANGE_CONTRACT_PATH = projectsRememberedViewHost(
  TEAM_ID,
  false
).route;

export const PROJECTS_DATE_RANGE_CONTRACT_VIEW = projectsDateRangeView(
  PROJECTS_DATE_RANGE_CONTRACT_PATH
);

export const PROJECTS_DATE_RANGE_CONTRACT_HARNESS = contractHarness(
  PROJECTS_DATE_RANGE_CONTRACT_VIEW,
  projectsDateRangePersistKey(TEAM_ID, false),
  {
    alternates: { dateRange: "90d" },
    corrupt: { dateRange: "1y" },
    links: [{ search: "range=30d", values: { dateRange: "30d" } }],
    oldLinks: [],
    samples: { dateRange: "60d" },
    useSurface: useProjectsDateRangeSurface,
  }
);

function useProjectsDateRangeSurface() {
  const { setRange, view } = useProjectsDateRangeView(TEAM_ID, false);
  const set = useCallback(
    (_field: "dateRange", value: string | null) => {
      if (value !== null) {
        setRange(value);
      }
    },
    [setRange]
  );
  return { isReady: view.isReady, set, value: view.value };
}
