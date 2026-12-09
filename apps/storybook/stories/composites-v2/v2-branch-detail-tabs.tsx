import {
  BranchActivityPanel,
  BranchDetailsPanel,
  BranchSessionsPanel,
} from "@repo/app/branches/components/detail-design/branch-detail-design-preview";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import type { ReactNode } from "react";

function TabFrame({ children }: { children: ReactNode }) {
  return (
    <TooltipProvider>
      <div className="flex h-screen flex-col bg-background">{children}</div>
    </TooltipProvider>
  );
}

export function BranchDetailsTabDemo() {
  return (
    <TabFrame>
      <BranchDetailsPanel />
    </TabFrame>
  );
}

export function BranchSessionsTabDemo() {
  return (
    <TabFrame>
      <BranchSessionsPanel />
    </TabFrame>
  );
}

export function BranchActivityTabDemo() {
  return (
    <TabFrame>
      <BranchActivityPanel />
    </TabFrame>
  );
}
