import {
  LIST_PAGE_EMPTY_GROUP_KEY,
  ListPageView,
} from "@repo/api/src/types/list-page-contract";
import type { ListCompileRequest } from "./compile-list-query";
import type { ListQueryIdentityInput } from "./list-keyset-cursor";

export type ListGroupQuery = {
  view?: ListPageView;
  groupBy?: string;
  groupKey?: string;
  secondaryGroupBy?: string;
  secondaryGroupKey?: string;
};

export function listGroupRequest(
  query: ListGroupQuery
): Pick<ListCompileRequest, "group" | "groupHeadersBy"> {
  if (query.groupBy === undefined) {
    return {};
  }
  if (query.view === ListPageView.Groups) {
    return {
      groupHeadersBy:
        query.secondaryGroupBy === undefined
          ? query.groupBy
          : { field: query.groupBy, secondary: query.secondaryGroupBy },
    };
  }
  if (query.groupKey === undefined) {
    return {};
  }
  const secondary =
    query.secondaryGroupBy === undefined ||
    query.secondaryGroupKey === undefined
      ? undefined
      : {
          field: query.secondaryGroupBy,
          key: groupKeyValue(query.secondaryGroupKey),
        };
  return {
    group: {
      field: query.groupBy,
      key: groupKeyValue(query.groupKey),
      ...(secondary === undefined ? {} : { secondary }),
    },
  };
}

export function listGroupIdentity(
  query: ListGroupQuery
): Pick<
  ListQueryIdentityInput,
  "groupBy" | "groupKey" | "secondaryGroupBy" | "secondaryGroupKey"
> {
  return {
    groupBy: query.groupBy,
    groupKey: query.groupKey,
    ...(query.secondaryGroupBy === undefined
      ? {}
      : { secondaryGroupBy: query.secondaryGroupBy }),
    ...(query.secondaryGroupKey === undefined
      ? {}
      : { secondaryGroupKey: query.secondaryGroupKey }),
  };
}

function groupKeyValue(key: string): string | null {
  return key === LIST_PAGE_EMPTY_GROUP_KEY ? null : key;
}
