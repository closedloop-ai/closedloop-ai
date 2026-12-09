import { useRememberedTab } from "@repo/app/shared/hooks/use-remembered-tab";
import { contractHarness } from "@repo/app/shared/remembered-view/testing/contract-harness";
import { useCallback, useMemo } from "react";
import {
  projectDetailTabPersistKey,
  projectDetailTabRememberedView,
} from "../lib/project-detail-tab-remembered-view";

const TEAM_ID = "team-contract";
const PROJECT_ID = "project-contract";

export const PROJECT_DETAIL_TAB_CONTRACT_PATH = `/teams/${TEAM_ID}/projects/${PROJECT_ID}`;

export const PROJECT_DETAIL_TAB_CONTRACT_VIEW = projectDetailTabRememberedView(
  TEAM_ID,
  PROJECT_ID
);

export const PROJECT_DETAIL_TAB_CONTRACT_HARNESS = contractHarness(
  PROJECT_DETAIL_TAB_CONTRACT_VIEW,
  projectDetailTabPersistKey(TEAM_ID, PROJECT_ID),
  {
    alternates: { tab: "plans" },
    corrupt: { tab: "roadmap" },
    links: [{ search: "tab=documents", values: { tab: "documents" } }],
    oldLinks: [{ search: "tab=features", values: { tab: "issues" } }],
    samples: { tab: "branches" },
    useSurface: useProjectTabSurface,
  }
);

function useProjectTabSurface() {
  const { activeTab, isReady, setActiveTab } = useRememberedTab(
    PROJECT_DETAIL_TAB_CONTRACT_VIEW,
    projectDetailTabPersistKey(TEAM_ID, PROJECT_ID)
  );
  const set = useCallback(
    (_field: "tab", value: string) => setActiveTab(value),
    [setActiveTab]
  );
  const value = useMemo(() => ({ tab: activeTab }), [activeTab]);
  return { isReady, set, value };
}
