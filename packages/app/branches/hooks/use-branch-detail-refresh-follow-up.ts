import { useEffect, useRef } from "react";

export function useBranchDetailRefreshFollowUp(
  refreshPending: boolean,
  detailKey: string,
  dataUpdatedAt: number,
  refetch: () => Promise<unknown>
): void {
  const followUps = useRef<{ key: string; count: number; armedAt: number }>({
    key: detailKey,
    count: 0,
    armedAt: Number.NaN,
  });
  const refetchRef = useRef(refetch);
  refetchRef.current = refetch;

  useEffect(() => {
    if (followUps.current.key !== detailKey) {
      followUps.current = { key: detailKey, count: 0, armedAt: Number.NaN };
    }
    if (
      !refreshPending ||
      followUps.current.armedAt === dataUpdatedAt ||
      followUps.current.count >= BRANCH_DETAIL_REFRESH_FOLLOW_UP_LIMIT
    ) {
      return;
    }
    const timer = setTimeout(() => {
      followUps.current.armedAt = dataUpdatedAt;
      followUps.current.count += 1;
      refetchRef.current().catch(() => undefined);
    }, BRANCH_DETAIL_REFRESH_FOLLOW_UP_DELAY_MS);
    return () => clearTimeout(timer);
  }, [refreshPending, detailKey, dataUpdatedAt]);
}

export const BRANCH_DETAIL_REFRESH_FOLLOW_UP_DELAY_MS = 5000;

export const BRANCH_DETAIL_REFRESH_FOLLOW_UP_LIMIT = 3;
