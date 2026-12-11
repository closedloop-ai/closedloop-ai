"use client";

import type { ComputeTarget } from "@repo/api/src/types/compute-target";
import { type UseQueryOptions, useQuery } from "@tanstack/react-query";
import { useApiClient } from "../../shared/api/use-api-client";
import { computeTargetKeys } from "./compute-target-query-keys";
import { fetchComputeTargetsSnapshot } from "./compute-targets-snapshot";

export function useComputeTargets(
  options?: Omit<UseQueryOptions<ComputeTarget[]>, "queryKey" | "queryFn">
) {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: computeTargetKeys.list(),
    queryFn: () => fetchComputeTargetsSnapshot(apiClient),
    ...options,
  });
}
