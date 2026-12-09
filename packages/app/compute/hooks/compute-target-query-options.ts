export const COMPUTE_TARGETS_POLL_INTERVAL_MS = 30_000;

function computeTargetsRefetchInterval(query: {
  state: { status: string };
}): number | false {
  return query.state.status === "error"
    ? false
    : COMPUTE_TARGETS_POLL_INTERVAL_MS;
}

export const COMPUTE_TARGETS_QUERY_OPTIONS = {
  staleTime: COMPUTE_TARGETS_POLL_INTERVAL_MS,
  refetchInterval: computeTargetsRefetchInterval,
} as const;
