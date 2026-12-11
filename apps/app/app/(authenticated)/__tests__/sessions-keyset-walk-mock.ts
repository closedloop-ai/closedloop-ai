type MockedListRead =
  | {
      data?: { items: unknown[]; total?: number };
      isError?: boolean;
      isLoading?: boolean;
      isLoadingError?: boolean;
      isStale?: boolean;
      refetch?: () => unknown;
    }
  | undefined;

export function walkFromListRead(read: MockedListRead) {
  const data = read?.data;
  return {
    rows: data?.items ?? [],
    total: data?.total ?? null,
    hasData: data !== undefined,
    hasMore: false,
    loadedVersion: data === undefined ? 0 : 1,
    isLoading: read?.isLoading ?? false,
    isFetching: false,
    isError: Boolean(read?.isError ?? read?.isLoadingError),
    loadMore: () => undefined,
    refetch: read?.refetch ?? (() => undefined),
    queryIdentity: [],
    restoreKey: null,
    loadingLabel: "",
    batchColumns: [],
    facets: undefined,
    isStale: read?.isStale ?? false,
  };
}
