"use client";

import { DocSyncConfigContext } from "@repo/collaboration/client/doc-sync-config";
import type { ReactNode } from "react";
import { useDocSyncConfig } from "../hooks/use-doc-sync-config";

type CollaborationProviderWrapperProps = {
  children: ReactNode;
};

export function CollaborationProviderWrapper({
  children,
}: Readonly<CollaborationProviderWrapperProps>) {
  const docSyncConfig = useDocSyncConfig();
  return (
    <DocSyncConfigContext.Provider value={docSyncConfig}>
      {children}
    </DocSyncConfigContext.Provider>
  );
}
