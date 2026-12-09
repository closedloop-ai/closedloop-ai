"use client";

import { focusManager, onlineManager } from "@tanstack/react-query";
import { useEffect, useRef } from "react";

export type QueryFreshnessGroupMember = {
  isError: boolean;
  isStale: boolean;
  refetch: (options?: { cancelRefetch?: boolean }) => unknown;
};

export function useQueryFreshnessGroup(
  members: readonly QueryFreshnessGroupMember[]
) {
  const membersRef = useRef(members);
  membersRef.current = members;

  useEffect(() => {
    const syncGroup = () => {
      const current = membersRef.current;
      if (current.some((member) => member.isError)) {
        return;
      }
      for (const member of current) {
        if (member.isStale) {
          member.refetch({ cancelRefetch: false });
        }
      }
    };
    const unsubscribeFocus = focusManager.subscribe((focused) => {
      if (focused) {
        syncGroup();
      }
    });
    const unsubscribeOnline = onlineManager.subscribe((online) => {
      if (online) {
        syncGroup();
      }
    });
    return () => {
      unsubscribeFocus();
      unsubscribeOnline();
    };
  }, []);
}
