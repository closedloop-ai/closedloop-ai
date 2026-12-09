"use client";

import type { RouteParams } from "./navigation-adapter";
import { useNavigationAdapter } from "./provider";

export function useRouteParams(): RouteParams {
  return useNavigationAdapter().useRouteParamsValue();
}
