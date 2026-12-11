"use client";

import { useLinkedSearchWriter } from "@repo/app/shared/hooks/use-linked-search-writer";
import { useNavigation } from "@repo/navigation/use-navigation";
import { usePath } from "@repo/navigation/use-path";
import { useSearchParamsValue } from "@repo/navigation/use-search-params-value";
import { useCallback } from "react";
import {
  readSessionTraceRouteState,
  type SessionTraceRouteState,
  writeSessionTraceRouteState,
} from "../lib/session-trace/session-trace-route-state";

export function useSessionTraceRouteState(): {
  routeState: SessionTraceRouteState;
  setRouteState: (next: SessionTraceRouteState) => void;
} {
  const navigation = useNavigation();
  const pathname = usePath();
  const searchParams = useSearchParamsValue();
  const { readLatest, replaceSearch } = useLinkedSearchWriter(
    pathname,
    searchParams,
    navigation.replace
  );
  const search = searchParams.toString();
  const routeState = readSessionTraceRouteState(search);

  const setRouteState = useCallback(
    (next: SessionTraceRouteState) => {
      replaceSearch(
        new URLSearchParams(
          writeSessionTraceRouteState(next, readLatest().toString())
        )
      );
    },
    [readLatest, replaceSearch]
  );

  return { routeState, setRouteState };
}
