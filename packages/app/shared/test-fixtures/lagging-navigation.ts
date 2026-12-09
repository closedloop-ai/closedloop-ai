import {
  createMemoryNavigation,
  type MemoryNavigation,
} from "@repo/navigation/memory-adapter";
import type {
  NavigationActions,
  NavigationAdapter,
  ReadonlySearchParams,
} from "@repo/navigation/navigation-adapter";
import { useMemo } from "react";

type LaggingNavigation = Omit<MemoryNavigation, "adapter"> & {
  adapter: NavigationAdapter;
  replacedHrefs: string[];
  landReplaces: () => void;
};

export function createLaggingNavigation(
  initialPath: string
): LaggingNavigation {
  const memory = createMemoryNavigation({ initialPath, orgSlug: "org" });
  const replacedHrefs: string[] = [];
  const queued: string[] = [];
  const actions: NavigationActions = {
    navigate: memory.navigate,
    back: noop,
    forward: noop,
    refresh: noop,
    replace: (href: string) => {
      replacedHrefs.push(href);
      queued.push(href);
    },
  };
  const adapter: NavigationAdapter = {
    ...memory.adapter,
    useNavigationActions: () => actions,
    useSearchParamsSnapshot: (): ReadonlySearchParams => {
      const shared = memory.adapter.useSearchParamsSnapshot();
      return useMemo(() => new URLSearchParams(shared.toString()), [shared]);
    },
  };
  return {
    ...memory,
    adapter,
    replacedHrefs,
    landReplaces: () => {
      const newest = queued.splice(0).at(-1);
      if (newest !== undefined) {
        memory.replace(newest);
      }
    },
  };
}

function noop() {
  return undefined;
}
