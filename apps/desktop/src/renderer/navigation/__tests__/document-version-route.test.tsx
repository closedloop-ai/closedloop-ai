import { useDocumentVersionParam } from "@repo/app/documents/hooks/use-document-version-param";
import { NavigationProvider } from "@repo/navigation/provider";
import { useNavigation } from "@repo/navigation/use-navigation";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { createDesktopNavigation } from "../desktop-adapter";
import { createFakeHashHost } from "./hash-host-fixture";

describe("document version routing under the desktop adapter", () => {
  it("pushes picks, drops the param on the latest, and restores on back and forward", () => {
    const navigation = createDesktopNavigation(
      createFakeHashHost("#/documents/DOC-1?tab=details&version=1")
    );
    const wrapper = ({ children }: { children: ReactNode }) => (
      <NavigationProvider adapter={navigation.adapter}>
        {children}
      </NavigationProvider>
    );
    const { result } = renderHook(
      () => ({ ...useDocumentVersionParam(), navigation: useNavigation() }),
      { wrapper }
    );

    expect(result.current.version).toBe(1);

    act(() => result.current.selectVersion(2, { isLatest: false }));
    expect(navigation.getHref()).toBe("/documents/DOC-1?tab=details&version=2");
    expect(navigation.getHistory()).toHaveLength(2);

    act(() => result.current.selectVersion(3, { isLatest: true }));
    expect(navigation.getHref()).toBe("/documents/DOC-1?tab=details");
    expect(navigation.getHistory()).toHaveLength(3);
    expect(result.current.version).toBeUndefined();

    act(() => result.current.navigation.back());
    expect(result.current.version).toBe(2);
    act(() => result.current.navigation.back());
    expect(result.current.version).toBe(1);
    act(() => result.current.navigation.forward());
    expect(result.current.version).toBe(2);

    navigation.dispose();
  });
});
