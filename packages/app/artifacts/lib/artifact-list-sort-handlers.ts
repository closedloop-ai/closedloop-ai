import { productionSortColumn } from "@repo/app/artifacts/components/artifact-list-model";
import type { SortDirection } from "@repo/design-system/components/ui/sortable-column-header";
import type { Dispatch, RefObject, SetStateAction } from "react";

type SortTransaction = {
  column: string;
  direction: SortDirection;
  active: boolean;
};

export function artifactListSortHandlers(
  controller: {
    setSortBy: Dispatch<SetStateAction<string>>;
    setSortDir: Dispatch<SetStateAction<SortDirection>>;
    setSortActive: Dispatch<SetStateAction<boolean>>;
  },
  sort: {
    setSort: (column: string, direction: SortDirection) => void;
    clearSort: () => void;
  },
  transaction: RefObject<SortTransaction>,
  sortActive: boolean
) {
  return {
    setSortBy: (update: SetStateAction<string>) => {
      const next =
        typeof update === "function"
          ? update(transaction.current.column)
          : update;
      transaction.current.column = next;
      controller.setSortBy(next);
      if (transaction.current.active) {
        sort.setSort(productionSortColumn(next), transaction.current.direction);
      }
    },
    setSortDir: (update: SetStateAction<SortDirection>) => {
      const next =
        typeof update === "function"
          ? update(transaction.current.direction)
          : update;
      transaction.current.direction = next;
      controller.setSortDir(next);
      if (transaction.current.active) {
        sort.setSort(productionSortColumn(transaction.current.column), next);
      }
    },
    setSortActive: (update: SetStateAction<boolean>) => {
      const next = typeof update === "function" ? update(sortActive) : update;
      transaction.current.active = next;
      if (!next) {
        sort.clearSort();
      }
      controller.setSortActive(next);
    },
  };
}
