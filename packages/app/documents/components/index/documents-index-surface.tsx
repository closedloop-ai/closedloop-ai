"use client";

import type { ReactNode } from "react";
import {
  DocumentsCreateAction,
  DocumentsCreateProvider,
} from "./documents-create-action";
import { DocumentsUniversalIndexView } from "./documents-universal-index-view";

export function DocumentsIndexSurface({
  nestedRows,
  renderHeader,
}: Readonly<{
  /**
   * Render a nested row beneath its parent (ISS-14196: web and Desktop).
   */
  nestedRows?: boolean;
  renderHeader: (action: ReactNode) => ReactNode;
}>) {
  return (
    <DocumentsCreateProvider>
      <div className="flex min-h-0 flex-1 flex-col">
        {renderHeader(<DocumentsCreateAction label="Add document" />)}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <DocumentsUniversalIndexView nestedRows={nestedRows} />
        </div>
      </div>
    </DocumentsCreateProvider>
  );
}
