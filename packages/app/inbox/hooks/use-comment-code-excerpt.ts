"use client";

import { commentCodeExcerptSchema } from "@repo/api/src/types/comment-code-excerpt";
import { commentApiPaths } from "@repo/api/src/types/comment-thread-dto";
import { useQuery } from "@tanstack/react-query";
import { useApiClient } from "../../shared/api/use-api-client";

export function useCommentCodeExcerpt(threadId: string, enabled: boolean) {
  const api = useApiClient();
  return useQuery({
    queryKey: ["comment-code-excerpt", threadId],
    enabled,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
    queryFn: async ({ signal }) => {
      const body = await api.get(commentApiPaths.threadCodeExcerpt(threadId), {
        cache: "no-store",
        signal,
      });
      const parsed = commentCodeExcerptSchema.safeParse(body);
      return parsed.success ? parsed.data : null;
    },
  });
}
