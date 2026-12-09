"use client";

import { GroupByMode } from "@repo/app/documents/lib/group-by";
import { defineRememberedView } from "@repo/app/shared/remembered-view/remembered-view-declaration";
import { rememberedField } from "@repo/app/shared/remembered-view/remembered-view-field";
import { useOwnRecordStore } from "@repo/app/shared/remembered-view/remembered-view-stores";
import { useRememberedView } from "@repo/app/shared/remembered-view/use-remembered-view";

const VALID_MODES = new Set<GroupByMode>([
  GroupByMode.None,
  GroupByMode.Status,
  GroupByMode.Assignee,
  GroupByMode.Priority,
]);

function parseGroupBy(raw: unknown): GroupByMode | undefined {
  if (typeof raw === "string" && VALID_MODES.has(raw as GroupByMode)) {
    return raw as GroupByMode;
  }
  if (raw === true) {
    return GroupByMode.Status;
  }
  return;
}

export function useGroupBy(storageKey: string) {
  const view = useRememberedView(GROUP_BY_REMEMBERED_VIEW, {
    store: useOwnRecordStore(GROUP_BY_REMEMBERED_VIEW, storageKey),
  });
  return {
    groupBy: view.value.groupBy,
    setGroupBy: view.setGroupBy,
    resetGroupBy: view.reset,
  };
}

export const GROUP_BY_REMEMBERED_VIEW = defineRememberedView({
  fields: {
    groupBy: rememberedField<GroupByMode>({
      default: GroupByMode.None,
      legacy: { envelope: false, suffix: "" },
      optionsMenu: true,
      parse: parseGroupBy,
    }),
  },
  id: "group-by",
  keyPrefix: "",
});
