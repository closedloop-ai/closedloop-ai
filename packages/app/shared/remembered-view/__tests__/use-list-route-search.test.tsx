// @vitest-environment jsdom

import { WEB_SHELL_ROUTE_HREFS } from "@repo/app/shared/lib/primary-nav-destinations";
import { ShellNavigationRouteId } from "@repo/app/shared/lib/shell-navigation-contract";
import { useListRouteSearch } from "@repo/app/shared/remembered-view/use-list-route-search";
import { LIST_SEARCH_PARAM } from "@repo/app/shared/remembered-view/use-remembered-view-list-writer";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";

const LIST_ROUTE = WEB_SHELL_ROUTE_HREFS[ShellNavigationRouteId.Agents];
const OTHER_ROUTE = WEB_SHELL_ROUTE_HREFS[ShellNavigationRouteId.Sessions];
const ORG_LIST_PATH = `/acme${LIST_ROUTE}`;

function searchQuery(term: string): string {
  return new URLSearchParams({ [LIST_SEARCH_PARAM]: term }).toString();
}

function mountAt(initialPath: string) {
  const navigation = createMemoryNavigation({ initialPath });
  const view = renderHook(() => useListRouteSearch(LIST_ROUTE), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <NavigationProvider adapter={navigation.adapter}>
        {children}
      </NavigationProvider>
    ),
  });
  return { navigation, view };
}

afterEach(() => {
  localStorage.clear();
});

describe("ISS-13567 useListRouteSearch", () => {
  it("reads and writes its route's query under the web org segment", () => {
    const { navigation, view } = mountAt(
      `${ORG_LIST_PATH}?${searchQuery("deploy")}`
    );
    expect(view.result.current.params.get(LIST_SEARCH_PARAM)).toBe("deploy");

    act(() => view.result.current.replace(searchQuery("review")));

    expect(navigation.getCurrentHref()).toBe(
      `${ORG_LIST_PATH}?${searchQuery("review")}`
    );
    expect(view.result.current.search).toBe(searchQuery("review"));
  });

  it("keeps its last query and writes nothing while a kept-alive list is off its route", () => {
    const { navigation, view } = mountAt(
      `${LIST_ROUTE}?${searchQuery("deploy")}`
    );

    act(() => navigation.navigate(`${OTHER_ROUTE}?status=active`));

    expect(view.result.current.params.get(LIST_SEARCH_PARAM)).toBe("deploy");
    act(() => view.result.current.replace(searchQuery("review")));
    expect(navigation.getCurrentHref()).toBe(`${OTHER_ROUTE}?status=active`);
  });

  it("reads a ?search= link for the visit and never stores it", () => {
    const { navigation, view } = mountAt(
      `${ORG_LIST_PATH}?${searchQuery("deploy")}`
    );
    expect(view.result.current.params.get(LIST_SEARCH_PARAM)).toBe("deploy");

    act(() => navigation.navigate(ORG_LIST_PATH));

    expect(view.result.current.params.get(LIST_SEARCH_PARAM)).toBeNull();
    expect(localStorage.length).toBe(0);
  });
});
