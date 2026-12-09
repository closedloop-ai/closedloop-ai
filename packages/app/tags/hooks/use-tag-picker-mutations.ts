"use client";

import type { ApplyTagInput } from "@repo/api/src/types/tag";
import type { QueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { useApplyTag, useRemoveTag } from "./use-tags";

export function useTagPickerMutations({
  entityType,
  entityId,
  surface,
  queryClient,
}: Omit<ApplyTagInput, "tagId"> & { queryClient?: QueryClient }) {
  const apply = useApplyTag({ queryClient });
  const remove = useRemoveTag({ queryClient });
  const pendingRef = useRef(new Set<string>());
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const entityKey = `${entityType}:${entityId}:`;

  async function mutate(
    tagId: string,
    write: (input: ApplyTagInput) => Promise<unknown>
  ) {
    const key = `${entityKey}${tagId}`;
    if (pendingRef.current.has(key)) {
      return;
    }
    pendingRef.current.add(key);
    setPending(new Set(pendingRef.current));
    try {
      await write({ tagId, entityType, entityId, surface });
    } catch {
    } finally {
      pendingRef.current.delete(key);
      setPending(new Set(pendingRef.current));
    }
  }

  return {
    apply: (tagId: string) => {
      mutate(tagId, apply.mutateAsync);
    },
    remove: (tagId: string) => {
      mutate(tagId, remove.mutateAsync);
    },
    isPending: (tagId: string) => pending.has(`${entityKey}${tagId}`),
  };
}
