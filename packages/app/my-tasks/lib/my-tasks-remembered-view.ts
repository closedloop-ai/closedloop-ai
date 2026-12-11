"use client";

import type { FilterCategory } from "@repo/app/documents/components/table/filter-category";
import { DEFAULT_TAB_PARAM } from "@repo/app/shared/lib/detail-route-params";
import { WEB_SHELL_ROUTE_HREFS } from "@repo/app/shared/lib/primary-nav-destinations";
import { ShellNavigationRouteId } from "@repo/app/shared/lib/shell-navigation-contract";
import {
  type RememberedTabOptions,
  rememberedTabField,
  rememberedTabUrlCodec,
} from "@repo/app/shared/lib/tab-remembered-view";
import { enumField } from "@repo/app/shared/remembered-view/field-kinds";
import { defineRememberedView } from "@repo/app/shared/remembered-view/remembered-view-declaration";
import { useOwnRecordStore } from "@repo/app/shared/remembered-view/remembered-view-stores";
import { useListRouteSearch } from "@repo/app/shared/remembered-view/use-list-route-search";
import { useRememberedView } from "@repo/app/shared/remembered-view/use-remembered-view";
import {
  LIST_SEARCH_PARAM,
  useRememberedViewListWriter,
  writeListSearchParam,
} from "@repo/app/shared/remembered-view/use-remembered-view-list-writer";
import type { TableViewMode } from "@repo/design-system/components/ui/table-view-menu";
import { useCallback, useMemo } from "react";

const MY_TASKS_TAB_OFFERED = {
  all: true,
  branches: false,
  documents: true,
  features: true,
  plans: true,
} as const satisfies Record<FilterCategory, boolean>;

const MY_TASKS_VIEW_MODES = {
  card: true,
  list: true,
} as const satisfies Record<TableViewMode, true>;

export const MY_TASKS_DEFAULT_VIEW_MODE: TableViewMode = "list";

const MY_TASKS_TAB: RememberedTabOptions<FilterCategory> = {
  defaultTab: "all",
  param: DEFAULT_TAB_PARAM,
  validTabs: (Object.keys(MY_TASKS_TAB_OFFERED) as FilterCategory[]).filter(
    (tab) => MY_TASKS_TAB_OFFERED[tab]
  ),
};

const MY_TASKS_FIELDS = {
  tab: rememberedTabField(MY_TASKS_TAB),
  viewMode: enumField(Object.keys(MY_TASKS_VIEW_MODES) as TableViewMode[], {
    default: MY_TASKS_DEFAULT_VIEW_MODE,
    optionsMenu: true,
  }),
};

export const MY_TASKS_REMEMBERED_VIEW = defineRememberedView({
  fields: MY_TASKS_FIELDS,
  id: "my-tasks",
  keyPrefix: "table:view:",
  route: WEB_SHELL_ROUTE_HREFS[ShellNavigationRouteId.MyTasks],
  units: {
    tab: {
      url: rememberedTabUrlCodec<typeof MY_TASKS_FIELDS>("tab", MY_TASKS_TAB),
    },
  },
});

export const MY_TASKS_REMEMBERED_VIEW_KEY = "my-tasks";

export function useMyTasksRememberedView(resetOptionsMenu: () => void) {
  const own = useOwnRecordStore(
    MY_TASKS_REMEMBERED_VIEW,
    MY_TASKS_REMEMBERED_VIEW_KEY
  );
  const store = useMemo(
    () => ({ ...own, resetOptionsMenu }),
    [own, resetOptionsMenu]
  );
  const view = useRememberedView(MY_TASKS_REMEMBERED_VIEW, { store });
  const writeList = useRememberedViewListWriter(view);
  const { setTab: rememberTab } = view;
  const setTab = useCallback(
    (tab: FilterCategory) => {
      if (rememberTab(tab)) {
        writeList();
      }
    },
    [rememberTab, writeList]
  );
  const search =
    useListRouteSearch(MY_TASKS_REMEMBERED_VIEW.route).params.get(
      LIST_SEARCH_PARAM
    ) ?? "";
  const setSearch = useCallback(
    (next: string) => writeList((params) => writeListSearchParam(params, next)),
    [writeList]
  );
  return { ...view, search, setSearch, setTab };
}
