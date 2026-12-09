"use client";

import { useNavigation } from "@repo/navigation/use-navigation";
import { usePath } from "@repo/navigation/use-path";
import { useSearchParamsValue } from "@repo/navigation/use-search-params-value";
import { useCallback } from "react";
import { useLinkedSearchWriter } from "../hooks/use-linked-search-writer";
import type {
  RememberedFields,
  RememberedValues,
} from "./remembered-view-field";
import { isListRoute } from "./remembered-view-policy";
import {
  type RememberedView,
  useRememberedViewUrlMirror,
} from "./use-remembered-view";

export type RememberedListWrite = (
  edit?: (params: URLSearchParams) => void
) => void;

export function useRememberedViewListWriter<F extends RememberedFields>(
  view: Pick<
    RememberedView<F>,
    "isReady" | "isUrlBehind" | "linkedFormLags" | "route" | "writeParams"
  >,
  {
    extra,
    mirrorUrl = true,
    overrides,
  }: {
    readonly extra?: (params: URLSearchParams) => void;
    readonly mirrorUrl?: boolean;
    readonly overrides?: (
      value: RememberedValues<F>
    ) => Partial<RememberedValues<F>>;
  } = {}
): RememberedListWrite {
  const navigation = useNavigation();
  const path = usePath();
  const { readLatest, replaceSearch } = useLinkedSearchWriter(
    path,
    useSearchParamsValue(),
    navigation.replace
  );
  const { isReady, isUrlBehind, linkedFormLags, route, writeParams } = view;
  const onRoute = route === undefined || isListRoute(path, route);
  const writeList = useCallback<RememberedListWrite>(
    (edit) => {
      if (!onRoute) {
        return;
      }
      const latest = readLatest();
      const next = new URLSearchParams(latest);
      writeParams(next, overrides);
      extra?.(next);
      edit?.(next);
      if (next.toString() !== latest.toString()) {
        replaceSearch(next);
      }
    },
    [extra, onRoute, overrides, readLatest, replaceSearch, writeParams]
  );
  const mirror = useCallback(() => writeList(), [writeList]);
  useRememberedViewUrlMirror(
    { isReady: mirrorUrl && isReady, isUrlBehind, linkedFormLags },
    mirror
  );
  return writeList;
}

export const LIST_SEARCH_PARAM = "search";

export function writeListSearchParam(
  params: URLSearchParams,
  search: string
): void {
  if (search === "") {
    params.delete(LIST_SEARCH_PARAM);
  } else {
    params.set(LIST_SEARCH_PARAM, search);
  }
}
