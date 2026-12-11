"use client";

import { type KeyboardEvent, useEffect, useRef } from "react";

export function useInlineCommit(
  savedDraft: string,
  restore: (draft: string) => void
) {
  const touched = useRef(false);
  const saved = useRef(savedDraft);
  const writes = useRef({ confirmed: 0, latest: 0 });
  useEffect(() => {
    saved.current = savedDraft;
  }, [savedDraft]);

  return {
    markTouched: () => {
      touched.current = true;
    },
    onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "Enter") {
        event.preventDefault();
        event.currentTarget.blur();
      } else if (event.key === "Escape") {
        event.preventDefault();
        touched.current = false;
        restore(saved.current);
        event.currentTarget.blur();
      }
    },
    shouldWrite: () => touched.current,
    commit: <V>(
      mutation: InlineCommitMutation<V>,
      variables: V,
      draft: string
    ) => {
      touched.current = false;
      writes.current.latest += 1;
      const write = writes.current.latest;
      mutation.mutateAsync(variables).then(
        () => {
          if (write > writes.current.confirmed) {
            writes.current.confirmed = write;
            saved.current = draft;
          }
        },
        () => {
          if (write === writes.current.latest) {
            restore(saved.current);
          }
        }
      );
    },
  };
}

type InlineCommitMutation<V> = {
  mutateAsync: (variables: V) => Promise<unknown>;
};
