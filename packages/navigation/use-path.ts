"use client";

import { useNavigationAdapter } from "./provider";

export function usePath(): string {
  return useNavigationAdapter().usePathValue();
}
