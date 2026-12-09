"use client";

import {
  LIVE_BRIDGE_INVALIDATION_THROTTLE_MS,
  useLiveQueryBridge,
} from "../../shared/hooks/use-live-query-bridge";
import {
  branchAlwaysConvergePrefixes,
  branchBroadConvergePrefixes,
} from "../hooks/branch-cache-convergence";
import { branchesKeys } from "../hooks/use-branches";
import type { BranchesChange } from "./branches-data-source";
import { useBranchesDataSource, useBranchesQueryContext } from "./provider";

export function BranchesLiveBridge() {
  const dataSource = useBranchesDataSource();
  const { queryClient, queryIdentity } = useBranchesQueryContext();

  useLiveQueryBridge<BranchesChange>({
    subscribe: dataSource.subscribe,
    getChangeId: (change) => change.branchId,
    flush: ({ broad, ids }) => {
      for (const queryKey of branchAlwaysConvergePrefixes()) {
        queryClient.invalidateQueries({ queryKey });
      }

      if (broad) {
        for (const queryKey of branchBroadConvergePrefixes()) {
          queryClient.invalidateQueries({ queryKey });
        }
        return;
      }
      for (const branchId of ids) {
        queryClient.invalidateQueries({
          queryKey: branchesKeys
            .detail(dataSource.scope, branchId, queryIdentity)
            .slice(0, -1),
        });
        queryClient.invalidateQueries({
          queryKey: branchesKeys.trace(
            dataSource.scope,
            branchId,
            queryIdentity
          ),
        });
        queryClient.invalidateQueries({
          queryKey: branchesKeys.comments(
            dataSource.scope,
            branchId,
            queryIdentity
          ),
        });
      }
    },
  });

  return null;
}

export const INVALIDATION_THROTTLE_MS = LIVE_BRIDGE_INVALIDATION_THROTTLE_MS;
