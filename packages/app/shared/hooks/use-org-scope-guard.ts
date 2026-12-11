"use client";

import { useLayoutEffect, useMemo, useRef } from "react";
import { useOptionalAuthSnapshot } from "../auth/use-auth-snapshot";

export function useOrgScopeGuard(): OrgScopeGuard {
  const { orgId } = useOptionalAuthSnapshot();
  const liveOrgIdRef = useRef(orgId);
  useLayoutEffect(() => {
    liveOrgIdRef.current = orgId;
  }, [orgId]);
  return useMemo(
    () => ({
      capture: () => liveOrgIdRef.current,
      isStillCurrent: (captured: string | null) =>
        liveOrgIdRef.current === captured,
    }),
    []
  );
}

export type OrgScopeGuard = Readonly<{
  capture: () => string | null;
  isStillCurrent: (captured: string | null) => boolean;
}>;
