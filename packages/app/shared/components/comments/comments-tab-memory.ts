"use client";

import { useCallback, useMemo, useRef } from "react";

export type CommentsTabMemory<Tab extends string> = Partial<
  Record<Tab, boolean>
>;

export function rememberCommentsOpen<Tab extends string>(
  memory: CommentsTabMemory<Tab>,
  tab: Tab,
  open: boolean,
  hiddenTabs: readonly Tab[]
): CommentsTabMemory<Tab> {
  return hiddenTabs.includes(tab) ? memory : { ...memory, [tab]: open };
}

export function commentsOpenForTab<Tab extends string>(
  memory: CommentsTabMemory<Tab>,
  tab: Tab,
  hiddenTabs: readonly Tab[]
): boolean {
  return !hiddenTabs.includes(tab) && memory[tab] === true;
}

export function commentsOpenAfterTabChange<Tab extends string>({
  from,
  hiddenTabs,
  memory,
  open,
  to,
}: {
  from: Tab;
  hiddenTabs: readonly Tab[];
  memory: CommentsTabMemory<Tab>;
  open: boolean;
  to: Tab;
}): { memory: CommentsTabMemory<Tab>; open: boolean } {
  const next = rememberCommentsOpen(memory, from, open, hiddenTabs);
  return { memory: next, open: commentsOpenForTab(next, to, hiddenTabs) };
}

export function useCommentsTabMemory<Tab extends string>(
  initial: CommentsTabMemory<Tab>,
  hiddenTabs: readonly Tab[]
) {
  const memoryRef = useRef(initial);
  const remember = useCallback(
    (tab: Tab, open: boolean) => {
      memoryRef.current = rememberCommentsOpen(
        memoryRef.current,
        tab,
        open,
        hiddenTabs
      );
    },
    [hiddenTabs]
  );
  const changeTab = useCallback(
    (from: Tab, to: Tab, open: boolean) => {
      const result = commentsOpenAfterTabChange({
        from,
        hiddenTabs,
        memory: memoryRef.current,
        open,
        to,
      });
      memoryRef.current = result.memory;
      return result.open;
    },
    [hiddenTabs]
  );
  return useMemo(() => ({ changeTab, remember }), [changeTab, remember]);
}
