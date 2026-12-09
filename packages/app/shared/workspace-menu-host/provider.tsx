"use client";

import { createContext, type ReactNode, useContext } from "react";
import type { WorkspaceMenuHostAdapter } from "./workspace-menu-host-adapter";

const WorkspaceMenuHostAdapterContext =
  createContext<WorkspaceMenuHostAdapter | null>(null);

export function WorkspaceMenuHostAdapterProvider({
  adapter,
  children,
}: {
  adapter: WorkspaceMenuHostAdapter;
  children?: ReactNode;
}) {
  return (
    <WorkspaceMenuHostAdapterContext.Provider value={adapter}>
      {children}
    </WorkspaceMenuHostAdapterContext.Provider>
  );
}

export function useWorkspaceMenuHostAdapter(): WorkspaceMenuHostAdapter | null {
  return useContext(WorkspaceMenuHostAdapterContext);
}
