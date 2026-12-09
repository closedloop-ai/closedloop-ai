"use client";

import { SearchTypeahead } from "@repo/app/search/components/search-typeahead";
import { MY_ARTIFACTS_NAV_PATH } from "@repo/app/shared/lib/my-artifacts-nav";
import { useNavigation } from "@repo/navigation/use-navigation";
import { useOrgPath } from "@repo/navigation/use-org-path";
import { usePath } from "@repo/navigation/use-path";
import { useSearchParamsValue } from "@repo/navigation/use-search-params-value";
import { useEffect, useState } from "react";
import { useNavOrgSlug } from "@/hooks/use-org-slug";

export const Search = () => {
  const orgSlug = useNavOrgSlug();
  const buildOrgPath = useOrgPath();
  const navigation = useNavigation();
  const pathname = usePath();
  const searchParams = useSearchParamsValue();
  const [value, setValue] = useState("");
  const [pendingQuery, setPendingQuery] = useState("");

  const activeQuery = searchParams.get(WEB_SEARCH_QUERY_PARAM) ?? "";
  const activeTagId = searchParams.get("tagId") ?? "";
  const isSearchRoute = SEARCH_ROUTE_PATTERN.test(pathname);
  const hasActiveSearch = isSearchRoute && (!!activeQuery || !!activeTagId);
  const showClear = !!value || hasActiveSearch;

  useEffect(() => {
    if (isSearchRoute) {
      setValue(activeQuery);
      return;
    }

    setValue("");
  }, [activeQuery, isSearchRoute]);

  useEffect(() => {
    if (!(orgSlug && pendingQuery)) {
      return;
    }

    setPendingQuery("");
    navigation.navigate(searchHref(orgSlug, pendingQuery));
  }, [navigation, orgSlug, pendingQuery]);

  const resetSearch = () => {
    setValue("");
    setPendingQuery("");

    if (hasActiveSearch) {
      navigation.replace(buildOrgPath(MY_ARTIFACTS_NAV_PATH), {
        scroll: false,
      });
    }
  };

  const handleSubmit = (submittedValue: string) => {
    const trimmed = submittedValue.trim();
    if (!trimmed) {
      resetSearch();
      return;
    }

    if (orgSlug) {
      navigation.navigate(searchHref(orgSlug, trimmed));
      return;
    }

    setPendingQuery(trimmed);
  };

  return (
    <SearchTypeahead
      nativeAction={buildOrgPath(SEARCH_PATH)}
      nativeInputName={WEB_SEARCH_QUERY_PARAM}
      nativeMethod="get"
      onClear={resetSearch}
      onSelectHit={() => setValue("")}
      onSubmit={handleSubmit}
      onValueChange={setValue}
      showClear={showClear}
      value={value}
    />
  );
};

const WEB_SEARCH_QUERY_PARAM = "q";
const SEARCH_PATH = "/search";
const SEARCH_ROUTE_PATTERN = /^(?:\/[^/]+)?\/search$/;

function searchHref(orgSlug: string, query: string): string {
  const params = new URLSearchParams({ [WEB_SEARCH_QUERY_PARAM]: query });
  return `/${orgSlug}${SEARCH_PATH}?${params.toString()}`;
}
