"use client";

import { DatadogAppRouter } from "@datadog/browser-rum-nextjs";
import { getSelectedParams } from "next/dist/client/components/router-reducer/compute-changed-path";
import { GlobalLayoutRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import type { FlightRouterState } from "next/dist/shared/lib/app-router-types";
import {
  NavigationPromisesContext,
  PathParamsContext,
} from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import {
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
} from "react";
import { usePathValue } from "@/lib/navigation/next-adapter";

let startedPathname: string | null = null;

const useViewStartEffect =
  globalThis.window === undefined ? useEffect : useLayoutEffect;

export function DatadogRouteViewTracker() {
  const pathname = usePathValue();
  const [trackedPathname, setTrackedPathname] = useState<string | null>(null);

  useViewStartEffect(() => {
    if (startedPathname === pathname) {
      return;
    }
    startedPathname = pathname;
    setTrackedPathname(pathname);
  }, [pathname]);

  return trackedPathname === pathname ? (
    <PageRouteParams>
      <DatadogAppRouter />
    </PageRouteParams>
  ) : null;
}

function PageRouteParams({ children }: { children: ReactNode }) {
  const tree = useContext(GlobalLayoutRouterContext)?.tree;
  if (!tree) {
    return children;
  }
  return (
    <NavigationPromisesContext.Provider value={null}>
      <PathParamsContext.Provider
        value={getSelectedParams(childrenChain(tree))}
      >
        {children}
      </PathParamsContext.Provider>
    </NavigationPromisesContext.Provider>
  );
}

function childrenChain([
  segment,
  { children },
]: FlightRouterState): FlightRouterState {
  return [segment, children ? { children: childrenChain(children) } : {}];
}
