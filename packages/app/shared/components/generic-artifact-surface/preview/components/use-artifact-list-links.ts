"use client";

import { type RefObject, useCallback, useRef } from "react";
import type { RememberedValues } from "../../../../remembered-view/remembered-view-field";
import {
  type RememberedListWrite,
  useRememberedViewListWriter,
} from "../../../../remembered-view/use-remembered-view-list-writer";
import { validArtifactDateRange } from "./artifact-date-dimension";
import type {
  ArtifactListRememberedBinding,
  ArtifactListRememberedFields,
} from "./artifact-list-remembered-view";

type Values = RememberedValues<ArtifactListRememberedFields>;

export type ArtifactListShown = {
  at: Values;
  differs: Partial<Values>;
};

type LinkOptions = {
  dateDimensionPresent: boolean;
  firstWindow: string;
  hideCompletedByDefault: boolean;
  namesFirstWindow: boolean;
  tableQuickFilters: boolean;
};

export function useArtifactListLinkedForm({
  dateDimensionPresent,
  firstWindow,
  hideCompletedByDefault,
  namesFirstWindow,
  tableQuickFilters,
}: LinkOptions): {
  linked: (value: Values) => Partial<Values>;
  shown: RefObject<ArtifactListShown | null>;
} {
  const shown = useRef<ArtifactListShown | null>(null);
  const linked = useCallback(
    (value: Values): Partial<Values> => ({
      ...Object.fromEntries(
        Object.entries(shown.current?.differs ?? {}).filter(
          ([field]) =>
            Reflect.get(value, field) ===
            Reflect.get(shown.current?.at ?? {}, field)
        )
      ),
      ...(tableQuickFilters
        ? { hideCompleted: value.hideCompleted ?? hideCompletedByDefault }
        : {}),
      ...(dateDimensionPresent && namesFirstWindow
        ? { dateRange: validArtifactDateRange(value.dateRange, firstWindow) }
        : {}),
    }),
    [
      dateDimensionPresent,
      firstWindow,
      hideCompletedByDefault,
      namesFirstWindow,
      tableQuickFilters,
    ]
  );
  return { linked, shown };
}

export function useArtifactListUrlWriter(
  remembered: ArtifactListRememberedBinding,
  tableQuickFilters: boolean
): RememberedListWrite {
  const extra = useCallback(
    (params: URLSearchParams) => {
      if (!tableQuickFilters) {
        params.delete(HIDE_COMPLETED_PARAM);
      }
    },
    [tableQuickFilters]
  );
  return useRememberedViewListWriter(remembered, { extra });
}

const HIDE_COMPLETED_PARAM = "hideCompleted";
