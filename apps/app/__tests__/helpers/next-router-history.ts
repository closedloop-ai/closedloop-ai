import { useSyncExternalStore } from "react";

export function createNextRouterHistory(initialHref: string) {
  let entries = [initialHref];
  let index = 0;
  let delayNextPush = false;
  let pendingHref: string | null = null;
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const listener of listeners) {
      listener();
    }
  };
  return {
    delayPush: () => {
      delayNextPush = true;
    },
    getPendingHref: () => pendingHref,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getHref: () => entries[index],
    getEntries: () => [...entries],
    reset: (href: string) => {
      delayNextPush = false;
      pendingHref = null;
      entries = [href];
      index = 0;
      emit();
    },
    actions: {
      push: (href: string) => {
        if (delayNextPush) {
          delayNextPush = false;
          pendingHref = href;
          return;
        }
        entries = [...entries.slice(0, index + 1), href];
        index += 1;
        emit();
      },
      replace: (href: string) => {
        entries[index] = href;
        emit();
      },
      back: () => {
        if (index > 0) {
          index -= 1;
          emit();
        }
      },
      forward: () => {
        if (index < entries.length - 1) {
          index += 1;
          emit();
        }
      },
      refresh: () => undefined,
    },
  };
}

export type NextRouterHistory = ReturnType<typeof createNextRouterHistory>;

export function nextNavigationModuleFor(route: NextRouterHistory) {
  const useHref = () =>
    useSyncExternalStore(route.subscribe, route.getHref, route.getHref);
  return {
    useRouter: () => route.actions,
    usePathname: () => useHref().split("?")[0],
    useParams: () => ({ orgSlug: "acme" }),
    useSearchParams: () => new URLSearchParams(useHref().split("?")[1] ?? ""),
  };
}
