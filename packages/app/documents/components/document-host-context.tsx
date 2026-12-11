"use client";

import { createContext, type ReactNode, useContext } from "react";

type DocumentHost = {
  hideHeaderBreadcrumbs?: boolean;
  deleteRedirectPath?: string;
  mobileSearch?: ReactNode;
  sidebarTrigger?: ReactNode;
};

const DocumentHostContext = createContext<DocumentHost | null>(null);

export function DocumentHostProvider({
  children,
  ...host
}: DocumentHost & { children: ReactNode }) {
  return (
    <DocumentHostContext.Provider value={host}>
      {children}
    </DocumentHostContext.Provider>
  );
}

export function DocumentHostMobileSearch() {
  return useContext(DocumentHostContext)?.mobileSearch ?? null;
}

export function DocumentHostSidebarTrigger() {
  return useContext(DocumentHostContext)?.sidebarTrigger ?? null;
}

export function DocumentHostBreadcrumbs({ children }: { children: ReactNode }) {
  const host = useContext(DocumentHostContext);
  return host?.hideHeaderBreadcrumbs ? null : children;
}

export function useDocumentHostDeleteRedirectPath(): string | undefined {
  return useContext(DocumentHostContext)?.deleteRedirectPath;
}
