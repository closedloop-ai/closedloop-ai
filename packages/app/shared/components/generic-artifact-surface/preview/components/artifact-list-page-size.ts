"use client";

import { useTablePageSizeOptions } from "@repo/app/shared/hooks/use-table-page-size-options";
import {
  resolveLegalTablePageSize,
  TABLE_PAGE_SIZE_OPTIONS_EXTENDED,
} from "@repo/design-system/components/ui/table-page-size-select";
import { useCallback, useState } from "react";
import type { ArtifactListPageSize } from "./artifact-list-remembered-view";

export function useArtifactListPageSize({
  remembered,
  scopeKey,
  setRemembered,
}: {
  remembered: ArtifactListPageSize;
  scopeKey: string | null;
  setRemembered: (pageSize: ArtifactListPageSize) => unknown;
}): ReturnType<typeof useTablePageSizeOptions> & {
  setPageSize: (pageSize: number) => void;
} {
  const [visit, setVisit] = useState<VisitPageSize | null>(null);
  const visitPageSize = visit?.scopeKey === scopeKey ? visit.pageSize : null;
  const ladder = useTablePageSizeOptions(visitPageSize ?? remembered);
  const { isExtendedLadderEnabled, options, pageSize } = ladder;
  const setPageSize = useCallback(
    (next: number) => {
      if (resolveLegalTablePageSize(next, options) === pageSize) {
        return;
      }
      const rung = TABLE_PAGE_SIZE_OPTIONS_EXTENDED.find(
        (offered) => offered === next
      );
      if (isExtendedLadderEnabled && rung !== undefined) {
        setVisit(null);
        setRemembered(rung);
        return;
      }
      setVisit({ pageSize: next, scopeKey });
    },
    [isExtendedLadderEnabled, options, pageSize, scopeKey, setRemembered]
  );
  return { ...ladder, setPageSize };
}

type VisitPageSize = {
  scopeKey: string | null;
  pageSize: number;
};
