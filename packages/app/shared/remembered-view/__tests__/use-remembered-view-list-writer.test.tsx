import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import type { NavigationAdapter } from "@repo/navigation/navigation-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { useMemoryRememberedStore } from "../remembered-view-stores";
import { FIXTURE_VIEW } from "../testing/fixture-declaration";
import { useRememberedView } from "../use-remembered-view";
import { useRememberedViewListWriter } from "../use-remembered-view-list-writer";

describe("useRememberedViewListWriter", () => {
  it("writes the view, then `extra`, then the call's own edit, in one replace", () => {
    const { navigation, result } = renderWriter();
    act(() => {
      result.current.view.setLayout("owner");
      result.current.writeList((params) => params.set("page", "3"));
    });
    expect(navigation.getCurrentHref()).toBe("/list?page=3&layout=owner");
  });

  it("makes no replace for a write that leaves the query as it is", () => {
    const { replace, result } = renderWriter();
    replace.mockClear();
    act(() => result.current.writeList());
    expect(replace).not.toHaveBeenCalled();
  });
});

function renderWriter() {
  const navigation = createMemoryNavigation({ initialPath: "/list?page=1" });
  const { useNavigationActions: readActions } = navigation.adapter;
  const actions = readActions();
  const replace = vi.fn(actions.replace);
  const adapter: NavigationAdapter = {
    ...navigation.adapter,
    useNavigationActions: () => ({ ...actions, replace }),
  };
  const rendered = renderHook(
    () => {
      const view = useRememberedView(FIXTURE_VIEW, {
        store: useMemoryRememberedStore(),
      });
      const writeList = useRememberedViewListWriter(view, {
        extra: (params) => params.set("page", "1"),
      });
      return { view, writeList };
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <NavigationProvider adapter={adapter}>{children}</NavigationProvider>
      ),
    }
  );
  return { ...rendered, navigation, replace };
}
