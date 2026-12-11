import {
  EMPTY_TABLE_GROUPING,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";
import { useNavigation } from "@repo/navigation/use-navigation";
import { usePath } from "@repo/navigation/use-path";
import { useSearchParamsValue } from "@repo/navigation/use-search-params-value";
import { useCallback } from "react";
import { useLinkedSearchWriter } from "../hooks/use-linked-search-writer";
import { EMPTY_TABLE_COLLAPSED_GROUPS } from "../lib/table-collapsed-groups";
import { TABLE_GROUP_LEVEL_LINK } from "../lib/table-group-view-params";

export function useLinkedGroupParamWriter() {
  const navigation = useNavigation();
  const { readLatest, replaceSearch } = useLinkedSearchWriter(
    usePath(),
    useSearchParamsValue(),
    navigation.replace
  );
  const setGroupBy = useCallback(
    (fieldId: string) => {
      const next = readLatest();
      TABLE_GROUP_LEVEL_LINK.write(
        next,
        {
          ...EMPTY_TABLE_GROUPING,
          primary: {
            fieldId,
            order: TableGroupOrder.Custom,
            showEmptyGroups: false,
          },
        },
        EMPTY_TABLE_COLLAPSED_GROUPS,
        EMPTY_TABLE_GROUPING
      );
      replaceSearch(next);
    },
    [readLatest, replaceSearch]
  );
  return { setGroupBy };
}
