import { REMEMBERED_VIEW_CONTRACT_SUBJECTS } from "@repo/app/shared/remembered-view/__tests__/support/contract-subjects";
import type { ContractNavigationHost } from "@repo/app/shared/remembered-view/testing/remembered-view-contract";
import type { ReactNode } from "react";
import { useMemo, useSyncExternalStore } from "react";
import { vi } from "vitest";
import { AppNavigationProvider } from "../next-adapter";

vi.unmock("@repo/navigation/use-navigation");
vi.unmock("@repo/navigation/use-path");
vi.unmock("@repo/navigation/use-route-params");
vi.unmock("@repo/navigation/use-org-path");
vi.unmock("@repo/navigation/use-search-params-value");
vi.unmock("@repo/navigation/link");

const router = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const state = { params: new URLSearchParams(), path: "/", pushes: 0 };
  const commit = () => {
    const url = new URL(globalThis.window.location.href);
    state.path = url.pathname;
    state.params = new URLSearchParams(url.search);
    for (const listener of listeners) {
      listener();
    }
  };
  return {
    commit,
    state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    push: (href: string) => {
      state.pushes += 1;
      globalThis.window.history.pushState(null, "", href);
      commit();
    },
    replace: (href: string) => {
      globalThis.window.history.replaceState(null, "", href);
      commit();
    },
  };
});

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    back: () => globalThis.window.history.back(),
    forward: () => globalThis.window.history.forward(),
    push: router.push,
    refresh: vi.fn(),
    replace: router.replace,
  }),
  useParams: () => ({ orgSlug: "acme" }),
  usePathname: () =>
    useSyncExternalStore(
      router.subscribe,
      () => router.state.path,
      () => router.state.path
    ),
  useSearchParams: () => {
    const shared = useSyncExternalStore(
      router.subscribe,
      () => router.state.params,
      () => router.state.params
    );
    return useMemo(() => new URLSearchParams(shared.toString()), [shared]);
  },
}));

for (const subject of REMEMBERED_VIEW_CONTRACT_SUBJECTS) {
  subject.describe(webHost(`/acme${subject.path}`));
}

function webHost(path: string): ContractNavigationHost {
  return {
    elsewhere: "/acme/dashboard",
    home: path,
    name: "web Next",
    open(search, at = path) {
      globalThis.window.history.replaceState(
        null,
        "",
        search ? `${at}?${search}` : at
      );
      router.state.pushes = 0;
      router.commit();
      return {
        Wrapper: ({ children }: { children: ReactNode }) => (
          <AppNavigationProvider>{children}</AppNavigationProvider>
        ),
        canGoBack: () => router.state.pushes > 0,
        search: () => globalThis.window.location.search,
      };
    },
  };
}
