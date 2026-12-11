"use client";

import { useNavigation } from "@repo/navigation/use-navigation";
import { usePath } from "@repo/navigation/use-path";
import { useSearchParamsValue } from "@repo/navigation/use-search-params-value";
import { useMemo, useState } from "react";
import { useLinkedSearchWriter } from "../hooks/use-linked-search-writer";
import { isListRoute } from "./remembered-view-policy";

export type ListRouteSearch = {
  readonly search: string;
  readonly params: URLSearchParams;
  readonly replace: (query: string) => void;
};

export function useListRouteSearch(route: string | undefined): ListRouteSearch {
  const navigation = useNavigation();
  const path = usePath();
  const onRoute = route === undefined || isListRoute(path, route);
  const { replaceSearch, search } = useLinkedSearchWriter(
    path,
    useSearchParamsValue(),
    navigation.replace
  );
  const [kept, setKept] = useState(onRoute ? search : "");
  if (onRoute && kept !== search) {
    setKept(search);
  }
  const current = onRoute ? search : kept;
  return useMemo(
    () => ({
      params: new URLSearchParams(current),
      replace: onRoute ? replaceSearch : ignoreOffRouteWrite,
      search: current,
    }),
    [current, onRoute, replaceSearch]
  );
}

function ignoreOffRouteWrite(): void {}
