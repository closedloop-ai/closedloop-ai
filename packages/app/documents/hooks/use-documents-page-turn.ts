"use client";

import type { FindDocumentsOptions } from "@repo/api/src/types/document";
import { useApiClient } from "@repo/app/shared/api/use-api-client";
import { currentQueryCacheScope } from "@repo/app/shared/query/query-client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import {
  type DocumentsPageOptions,
  documentsPageQueryKey,
  documentsPageQueryOptions,
} from "./use-documents";

export function useDocumentsPageTurn(
  params: FindDocumentsOptions,
  options: DocumentsPageOptions & { enabled: boolean }
) {
  const api = useApiClient();
  const client = useQueryClient();
  const scope = currentQueryCacheScope(client);
  const pendingPage = useRef<{ fromHash: string; release: () => void } | null>(
    null
  );
  const queryOptions = documentsPageQueryOptions(api, params, options);
  const queryHash = client.defaultQueryOptions(queryOptions).queryHash;
  const query = useQuery(queryOptions);

  useEffect(() => {
    const pending = pendingPage.current;
    if (pending && (!options.enabled || pending.fromHash !== queryHash)) {
      pending.release();
      pendingPage.current = null;
    }
  }, [queryHash, options.enabled]);
  useEffect(
    () => () => {
      pendingPage.current?.release();
    },
    []
  );

  const startRead = (next: FindDocumentsOptions): (() => void) | undefined => {
    if (
      !options.enabled ||
      currentQueryCacheScope(client) !== scope ||
      client.getQueryState(documentsPageQueryKey(next))
    ) {
      return;
    }

    pendingPage.current?.release();
    const turn = { release: (): void => undefined };
    const adopted = new Promise<void>((resolve) => {
      turn.release = resolve;
    });
    const pending = { fromHash: queryHash, release: turn.release };
    pendingPage.current = pending;
    const nextOptions = documentsPageQueryOptions(api, next, options);
    client.prefetchQuery({
      ...nextOptions,
      queryFn: async () => {
        const [response] = await Promise.allSettled([
          nextOptions.queryFn(),
          adopted,
        ]);
        if (response.status === "rejected") {
          throw response.reason;
        }
        return response.value;
      },
    });
    return () => {
      pending.release();
      if (pendingPage.current === pending) {
        pendingPage.current = null;
      }
    };
  };

  return { query, startRead };
}
