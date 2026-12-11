"use client";

import { WorkspaceMenuHostAdapterProvider } from "@repo/app/shared/workspace-menu-host/provider";
import type { ReactNode } from "react";
import { useWebWorkspaceMenuHostAdapter } from "./web-workspace-menu-host-adapter";

export function WebWorkspaceMenuHostProvider({
  children,
}: {
  children?: ReactNode;
}) {
  const adapter = useWebWorkspaceMenuHostAdapter();
  return (
    <WorkspaceMenuHostAdapterProvider adapter={adapter}>
      {children}
    </WorkspaceMenuHostAdapterProvider>
  );
}
