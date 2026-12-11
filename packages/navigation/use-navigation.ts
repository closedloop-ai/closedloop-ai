"use client";

import type { NavigationActions } from "./navigation-adapter";
import { useNavigationAdapter } from "./provider";

export function useNavigation(): NavigationActions {
  return useNavigationAdapter().useNavigationActions();
}
