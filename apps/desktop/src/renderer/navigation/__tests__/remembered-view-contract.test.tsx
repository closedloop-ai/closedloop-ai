import { REMEMBERED_VIEW_CONTRACT_SUBJECTS } from "@repo/app/shared/remembered-view/__tests__/support/contract-subjects";
import type { ContractNavigationHost } from "@repo/app/shared/remembered-view/testing/remembered-view-contract";
import { NavigationProvider } from "@repo/navigation/provider";
import type { ReactNode } from "react";
import { afterEach } from "vitest";
import { createDesktopNavigation } from "../desktop-adapter";

const opened: { dispose: () => void }[] = [];

afterEach(() => {
  for (const navigation of opened.splice(0)) {
    navigation.dispose();
  }
  globalThis.location.hash = "";
});

for (const subject of REMEMBERED_VIEW_CONTRACT_SUBJECTS) {
  if (!subject.webOnly) {
    subject.describe(desktopHost(subject.path));
  }
}

function desktopHost(path: string): ContractNavigationHost {
  return {
    elsewhere: "/dashboard",
    home: path,
    name: "Desktop hash",
    open(search, at = path) {
      globalThis.location.hash = search ? `${at}?${search}` : at;
      const navigation = createDesktopNavigation();
      opened.push(navigation);
      return {
        Wrapper: ({ children }: { children: ReactNode }) => (
          <NavigationProvider adapter={navigation.adapter}>
            {children}
          </NavigationProvider>
        ),
        canGoBack: navigation.canGoBack,
        search: () => new URL(navigation.getHref(), "http://localhost").search,
      };
    },
  };
}
