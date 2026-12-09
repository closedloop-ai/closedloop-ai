import {
  ISSUE_DESIGN_SCENARIOS,
  IssueDesignState,
} from "@repo/app/issues/components/detail-design/issue-detail-design-fixtures";
import {
  IssueActivityDesignPanel,
  IssueArtifactPanel,
  IssueDetailsDesignPanel,
  IssueSessionsDesignPanel,
} from "@repo/app/issues/components/detail-design/issue-detail-design-preview";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import type { ReactNode } from "react";

function TabFrame({ children }: { children: ReactNode }) {
  return (
    <TooltipProvider>
      <div className="flex h-screen flex-col bg-background">{children}</div>
    </TooltipProvider>
  );
}

export function IssueArtifactTabDemo({
  editing = false,
  state = IssueDesignState.Default,
}: {
  editing?: boolean;
  state?: IssueDesignState;
}) {
  return (
    <TabFrame>
      <IssueArtifactPanel
        initialEditing={editing}
        onShowActivity={() => undefined}
        scenario={ISSUE_DESIGN_SCENARIOS[state]}
      />
    </TabFrame>
  );
}

export function IssueSessionsTabDemo() {
  return (
    <TabFrame>
      <IssueSessionsDesignPanel />
    </TabFrame>
  );
}

export function IssueDetailsTabDemo() {
  return (
    <TabFrame>
      <IssueDetailsDesignPanel />
    </TabFrame>
  );
}

export function IssueActivityTabDemo() {
  return (
    <TabFrame>
      <IssueActivityDesignPanel />
    </TabFrame>
  );
}
