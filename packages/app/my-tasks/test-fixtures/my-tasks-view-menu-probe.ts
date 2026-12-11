import { TableViewMenu } from "@repo/app/documents/components/table/table-view-menu";
import { useGroupBy } from "@repo/app/documents/hooks/use-group-by";
import {
  MY_TASKS_DEFAULT_COLUMNS,
  useColumnVisibility,
} from "@repo/app/shared/hooks/use-column-visibility";
import type { RememberedOptionsMenuProbe } from "@repo/app/shared/remembered-view/testing/options-menu-probe";
import { createElement, useCallback } from "react";
import { useMyTasksRememberedView } from "../lib/my-tasks-remembered-view";

export function myTasksViewMenuProbe(
  groupByKey: string
): RememberedOptionsMenuProbe {
  function MyTasksViewMenu() {
    const { groupBy, setGroupBy, resetGroupBy } = useGroupBy(groupByKey);
    const columns = useColumnVisibility({
      columns: MY_TASKS_DEFAULT_COLUMNS,
      orderStorageKey: null,
      storageKey: null,
    });
    const { resetColumnOrder, resetColumnVisibility } = columns;
    const remembered = useMyTasksRememberedView(
      useCallback(() => {
        resetGroupBy();
        resetColumnVisibility();
        resetColumnOrder();
      }, [resetColumnOrder, resetColumnVisibility, resetGroupBy])
    );
    const view = remembered.value.viewMode;
    const isListView = view === "list";
    return createElement(TableViewMenu, {
      columns: isListView ? MY_TASKS_DEFAULT_COLUMNS : undefined,
      groupBy: isListView ? groupBy : undefined,
      onChangeGroupBy: isListView ? setGroupBy : undefined,
      onChangeView: remembered.setViewMode,
      onResetView: remembered.reset,
      onToggle: isListView ? columns.toggleColumn : undefined,
      view,
      visibility: isListView ? columns.visibility : undefined,
    });
  }
  return { Page: MyTasksViewMenu, triggers: ["View"] };
}
