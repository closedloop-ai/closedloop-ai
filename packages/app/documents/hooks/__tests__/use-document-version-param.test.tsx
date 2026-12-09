import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { useNavigation } from "@repo/navigation/use-navigation";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { useDocumentVersionParam } from "../use-document-version-param";

const PATH = "/acme/documents/PRD-1";

function renderVersionParam(initialPath: string) {
  const nav = createMemoryNavigation({ initialPath });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <NavigationProvider adapter={nav.adapter}>{children}</NavigationProvider>
  );
  const view = renderHook(
    () => ({ ...useDocumentVersionParam(), navigation: useNavigation() }),
    { wrapper }
  );
  return { nav, ...view };
}

describe("useDocumentVersionParam", () => {
  it.each([
    [`${PATH}?version=2`, 2],
    [`${PATH}?version=2junk`, undefined],
    [PATH, undefined],
  ])("reads %s as version %s", (href, expected) => {
    expect(renderVersionParam(href).result.current.version).toBe(expected);
  });

  it("pushes an older version and keeps every other param", () => {
    const { nav, result } = renderVersionParam(`${PATH}?tab=details&thread=t1`);

    act(() => result.current.selectVersion(2, { isLatest: false }));

    expect(nav.getCurrentHref()).toBe(
      `${PATH}?tab=details&thread=t1&version=2`
    );
    expect(result.current.version).toBe(2);

    act(() => result.current.navigation.back());
    expect(nav.getCurrentHref()).toBe(`${PATH}?tab=details&thread=t1`);
  });

  it("writes the latest version as no param", () => {
    const { nav, result } = renderVersionParam(`${PATH}?tab=details&version=2`);

    act(() => result.current.selectVersion(3, { isLatest: true }));

    expect(nav.getCurrentHref()).toBe(`${PATH}?tab=details`);
    expect(nav.getHistory()).toHaveLength(2);
    expect(result.current.version).toBeUndefined();
  });

  it("adds no history entry when the latest is already shown without a param", () => {
    const { nav, result } = renderVersionParam(`${PATH}?tab=details`);

    act(() => result.current.selectVersion(4, { isLatest: true }));

    expect(nav.getCurrentHref()).toBe(`${PATH}?tab=details`);
    expect(nav.getHistory()).toHaveLength(1);
  });

  it("builds the href from the location when called, not when captured", () => {
    const { nav, result } = renderVersionParam(`${PATH}?tab=details`);
    const { selectVersion } = result.current;

    act(() => nav.navigate(`${PATH}?tab=activity`));
    act(() => selectVersion(2, { isLatest: false }));

    expect(nav.getCurrentHref()).toBe(`${PATH}?tab=activity&version=2`);
  });
});
