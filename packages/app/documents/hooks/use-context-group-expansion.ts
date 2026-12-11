"use client";

import { useCallback, useState } from "react";

export function useContextGroupExpansion({
  contextExpandedIds,
  defaultExpanded = false,
  isGroupExpanded,
  toggleGroup,
}: {
  contextExpandedIds: Set<string>;
  defaultExpanded?: boolean;
  isGroupExpanded: (key: string) => boolean;
  toggleGroup: (key: string) => void;
}) {
  const [collapsedContextIds, setCollapsedContextIds] = useState<Set<string>>(
    new Set()
  );
  const [collapsedDefaultIds, setCollapsedDefaultIds] = useState<Set<string>>(
    new Set()
  );

  const isTreeGroupExpanded = useCallback(
    (key: string) => {
      if (contextExpandedIds.has(key)) {
        return !collapsedContextIds.has(key);
      }
      if (defaultExpanded) {
        return !collapsedDefaultIds.has(key);
      }
      return isGroupExpanded(key);
    },
    [
      contextExpandedIds,
      collapsedContextIds,
      collapsedDefaultIds,
      defaultExpanded,
      isGroupExpanded,
    ]
  );

  const toggleTreeGroup = useCallback(
    (key: string) => {
      if (contextExpandedIds.has(key)) {
        setCollapsedContextIds((prev) => {
          const next = new Set(prev);
          if (next.has(key)) {
            next.delete(key);
          } else {
            next.add(key);
          }
          return next;
        });
        return;
      }
      if (defaultExpanded) {
        setCollapsedDefaultIds((current) => {
          const next = new Set(current);
          if (next.has(key)) {
            next.delete(key);
          } else {
            next.add(key);
          }
          return next;
        });
        return;
      }
      toggleGroup(key);
    },
    [contextExpandedIds, defaultExpanded, toggleGroup]
  );

  const expandTreeGroup = useCallback((key: string) => {
    setCollapsedDefaultIds((current) => {
      if (!current.has(key)) {
        return current;
      }
      const next = new Set(current);
      next.delete(key);
      return next;
    });
  }, []);

  return { expandTreeGroup, isTreeGroupExpanded, toggleTreeGroup };
}
