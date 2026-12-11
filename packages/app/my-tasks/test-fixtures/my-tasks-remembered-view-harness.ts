import type { FilterCategory } from "@repo/app/documents/components/table/filter-category";
import { contractHarness } from "@repo/app/shared/remembered-view/testing/contract-harness";
import type { RememberedViewContractHarness } from "@repo/app/shared/remembered-view/testing/remembered-view-contract";
import type { TableViewMode } from "@repo/design-system/components/ui/table-view-menu";
import { useCallback } from "react";
import {
  MY_TASKS_REMEMBERED_VIEW,
  MY_TASKS_REMEMBERED_VIEW_KEY,
  useMyTasksRememberedView,
} from "../lib/my-tasks-remembered-view";
import { myTasksViewMenuProbe } from "./my-tasks-view-menu-probe";

const MY_TASKS_GROUP_BY_PROBE_KEY = "table:groupBy:my-tasks-probe";

type MyTasksFields = (typeof MY_TASKS_REMEMBERED_VIEW)["fields"];

export const MY_TASKS_CONTRACT_HARNESS: RememberedViewContractHarness<MyTasksFields> =
  contractHarness(MY_TASKS_REMEMBERED_VIEW, MY_TASKS_REMEMBERED_VIEW_KEY, {
    alternates: { tab: "documents", viewMode: "list" },
    corrupt: { tab: "branches", viewMode: "kanban" },
    links: [{ search: "tab=features", values: { tab: "features" } }],
    optionsMenu: myTasksViewMenuProbe(MY_TASKS_GROUP_BY_PROBE_KEY),
    samples: { tab: "plans", viewMode: "card" },
    useSurface: useMyTasksSurface,
  });

function useMyTasksSurface() {
  const view = useMyTasksRememberedView(ignore);
  const { setTab, setViewMode } = view;
  const set = useCallback(
    (field: keyof MyTasksFields, value: unknown) => {
      const gestures: Record<keyof MyTasksFields, () => void> = {
        tab: () => setTab(value as FilterCategory),
        viewMode: () => setViewMode(value as TableViewMode),
      };
      gestures[field]();
    },
    [setTab, setViewMode]
  );
  return { isReady: view.isReady, reset: view.reset, set, value: view.value };
}

function ignore() {
  return;
}
