"use client";

import { useEffect, useState } from "react";
import { COLLABORATORS_COLUMN_ID } from "../../shared/components/generic-artifact-surface/preview/components/artifact-list-model";

export function useProjectPeopleDetail() {
  const [shown, setShown] = useState(false);
  return { shown, setShown };
}

export function useSyncProjectPeopleDetail(
  visibleColumnIds: ReadonlySet<string>,
  setShown: (shown: boolean) => void
) {
  const collaboratorsShown = visibleColumnIds.has(COLLABORATORS_COLUMN_ID);
  useEffect(() => {
    setShown(collaboratorsShown);
  }, [collaboratorsShown, setShown]);
}
