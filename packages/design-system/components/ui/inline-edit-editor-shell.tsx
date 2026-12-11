"use client";

import type { ReactNode } from "react";

type InlineEditEditorShellProps = {
  expanded: boolean;
  toolbar: ReactNode;
  children: ReactNode;
};

export function InlineEditEditorShell({
  expanded,
  toolbar,
  children,
}: Readonly<InlineEditEditorShellProps>) {
  return (
    <>
      {expanded ? toolbar : null}
      <div className="flex flex-col">{children}</div>
    </>
  );
}
