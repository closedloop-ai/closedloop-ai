import { createContext, type ReactNode, useContext } from "react";
import type { NavId } from "./route-table";

export type RegisterRouteScroller = (node: HTMLElement | null) => void;

const RouteScrollerContext = createContext<RegisterRouteScroller | null>(null);

export function RouteScrollerProvider({
  activeNavId,
  children,
  navId,
  registerRouteScroller,
}: {
  activeNavId: NavId | null;
  children: ReactNode;
  navId: NavId;
  registerRouteScroller: RegisterRouteScroller;
}) {
  return (
    <RouteScrollerContext.Provider
      value={
        navId === activeNavId
          ? registerRouteScroller
          : noRouteScrollerRegistration
      }
    >
      {children}
    </RouteScrollerContext.Provider>
  );
}

export function useRouteScrollerRegistration(): RegisterRouteScroller {
  return useContext(RouteScrollerContext) ?? noRouteScrollerRegistration;
}

const noRouteScrollerRegistration: RegisterRouteScroller = () => undefined;
