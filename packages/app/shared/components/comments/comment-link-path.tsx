"use client";

import { createContext, type ReactNode, useContext } from "react";

const CommentLinkPathContext = createContext<string | null>(null);

export function CommentLinkPathProvider({
  children,
  path,
}: Readonly<{ children: ReactNode; path: string | null }>) {
  return (
    <CommentLinkPathContext.Provider value={path}>
      {children}
    </CommentLinkPathContext.Provider>
  );
}

export function useCommentLinkPath(): string | null {
  return useContext(CommentLinkPathContext);
}
