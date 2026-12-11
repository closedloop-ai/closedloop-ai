import {
  DocumentActivityDesignPanel,
  DocumentArtifactPanel,
  DocumentDetailsDesignPanel,
  DocumentSessionsDesignPanel,
} from "@repo/app/documents/components/detail-design/document-detail-design-preview";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import type { ReactNode } from "react";

function TabFrame({ children }: { children: ReactNode }) {
  return (
    <TooltipProvider>
      <div className="flex h-screen flex-col bg-background">{children}</div>
    </TooltipProvider>
  );
}

export function DocumentArtifactTabDemo() {
  return (
    <TabFrame>
      <DocumentArtifactPanel />
    </TabFrame>
  );
}

export function DocumentSessionsTabDemo() {
  return (
    <TabFrame>
      <DocumentSessionsDesignPanel />
    </TabFrame>
  );
}

export function DocumentDetailsTabDemo() {
  return (
    <TabFrame>
      <DocumentDetailsDesignPanel />
    </TabFrame>
  );
}

export function DocumentActivityTabDemo() {
  return (
    <TabFrame>
      <DocumentActivityDesignPanel />
    </TabFrame>
  );
}
