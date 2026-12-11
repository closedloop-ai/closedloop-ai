"use client";

import type { OrgPathBuilder } from "./navigation-adapter";
import { useNavigationAdapter } from "./provider";

export function useOrgPath(): OrgPathBuilder {
  return useNavigationAdapter().useOrgPathBuilder();
}
