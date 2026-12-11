import { DEFAULT_TAB_PARAM } from "../../shared/lib/detail-route-params";
import {
  type RememberedTabOptions,
  rememberedTabField,
  rememberedTabUrlCodec,
} from "../../shared/lib/tab-remembered-view";
import { defineRememberedView } from "../../shared/remembered-view/remembered-view-declaration";

export const PROJECT_TABS = [
  "all",
  "overview",
  "documents",
  "issues",
  "plans",
  "branches",
] as const;
export type ProjectTab = (typeof PROJECT_TABS)[number];

const PROJECT_TAB_OPTIONS: RememberedTabOptions<ProjectTab> = {
  defaultTab: "all",
  param: DEFAULT_TAB_PARAM,
  tabAliases: { features: "issues" },
  validTabs: PROJECT_TABS,
};

export const PROJECT_DETAIL_TAB_KEY_PREFIX = "project-detail:tab:";

export function projectDetailTabRememberedView(
  teamId: string,
  projectId: string
) {
  return defineRememberedView<ProjectTabFields>({
    fields: PROJECT_TAB_FIELDS,
    id: "project-detail-tab",
    keyPrefix: PROJECT_DETAIL_TAB_KEY_PREFIX,
    route: `/teams/${teamId}/projects/${projectId}`,
    units: {
      tab: {
        url: rememberedTabUrlCodec<ProjectTabFields>(
          "tab",
          PROJECT_TAB_OPTIONS
        ),
      },
    },
  });
}

const PROJECT_TAB_FIELDS = { tab: rememberedTabField(PROJECT_TAB_OPTIONS) };
type ProjectTabFields = typeof PROJECT_TAB_FIELDS;

export function projectDetailTabPersistKey(
  teamId: string,
  projectId: string
): string {
  return `${teamId}:${projectId}`;
}
