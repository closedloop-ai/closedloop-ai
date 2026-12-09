"use client";

import type { ReadonlySearchParams } from "./navigation-adapter";
import { useNavigationAdapter } from "./provider";

export function useSearchParamsValue(): ReadonlySearchParams {
  return useNavigationAdapter().useSearchParamsSnapshot();
}
