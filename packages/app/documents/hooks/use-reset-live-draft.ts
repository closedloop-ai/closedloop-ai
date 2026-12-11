"use client";

import { useMutation } from "@tanstack/react-query";
import { useApiClient } from "../../shared/api/use-api-client";

export function useResetLiveDraft(documentId: string) {
  const apiClient = useApiClient();
  return useMutation({
    mutationFn: () =>
      apiClient.post<unknown>(`/documents/${documentId}/live-draft/reset`, {}),
  });
}
