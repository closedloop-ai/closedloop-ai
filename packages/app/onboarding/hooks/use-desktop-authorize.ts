"use client";

import {
  type DesktopAuthorizeMintRequest,
  type DesktopAuthorizeMintResult,
  desktopAuthorizeMintResultSchema,
} from "@repo/api/src/types/desktop-authorize";
import { useMutation } from "@tanstack/react-query";
import { useApiClient } from "../../shared/api/use-api-client";

export type {
  DesktopAuthorizeMintRequest,
  DesktopAuthorizeMintResult,
} from "@repo/api/src/types/desktop-authorize";

export function useDesktopAuthorizeMint() {
  const apiClient = useApiClient();

  return useMutation({
    mutationFn: async (
      input: DesktopAuthorizeMintRequest
    ): Promise<DesktopAuthorizeMintResult> => {
      const raw = await apiClient.postRaw<unknown>("/desktop/authorize", input);
      return desktopAuthorizeMintResultSchema.parse(raw);
    },
    meta: { suppressDefaultErrorToast: true },
    retry: 0,
  });
}
