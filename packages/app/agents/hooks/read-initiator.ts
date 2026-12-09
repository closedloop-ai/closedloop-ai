import { ReadInitiator } from "@repo/api/src/types/read-initiator";
import type { QueryClient, QueryKey } from "@tanstack/react-query";

let userRefetchInProgress = false;

export function queryReadInitiator({
  client,
  queryKey,
}: {
  client: QueryClient;
  queryKey: QueryKey;
}): ReadInitiator {
  if (userRefetchInProgress) {
    return ReadInitiator.User;
  }
  const state = client.getQueryState(queryKey);
  const settledBefore =
    state !== undefined &&
    (state.dataUpdatedAt > 0 ||
      state.errorUpdatedAt > 0 ||
      state.fetchFailureCount > 0);
  return settledBefore ? ReadInitiator.Background : ReadInitiator.User;
}

export function refetchAsUser<T>(refetch: () => Promise<T>): Promise<T> {
  userRefetchInProgress = true;
  try {
    return refetch();
  } finally {
    userRefetchInProgress = false;
  }
}
