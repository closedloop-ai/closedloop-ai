"use client";

import { useCallback, useState } from "react";
import type { WorkspaceMenuHostAdapter } from "../../../../shared/workspace-menu-host/workspace-menu-host-adapter";

export function useSignOut(adapter: WorkspaceMenuHostAdapter) {
  const [signOutFailed, setSignOutFailed] = useState(false);

  const signOut = useCallback(() => {
    setSignOutFailed(false);
    adapter.signOut().catch(() => setSignOutFailed(true));
  }, [adapter]);

  return { signOut, signOutFailed };
}
