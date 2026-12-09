import {
  SessionActivityPanel,
  SessionArtifactPanel,
  SessionDetailsPanel,
} from "@repo/app/agents/components/detail/detail-design/session-detail-design-preview";
import type { SessionTraceHandle } from "@repo/app/shared/components/session-trace/trace-contract";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import { type ReactNode, useRef, useState } from "react";

function TabFrame({ children }: { children: ReactNode }) {
  return (
    <TooltipProvider>
      <div className="flex h-screen flex-col bg-background">{children}</div>
    </TooltipProvider>
  );
}

export function SessionArtifactTabDemo() {
  const [activeRow, setActiveRow] = useState<number | null>(null);
  const traceRef = useRef<SessionTraceHandle>(null);
  return (
    <TabFrame>
      <SessionArtifactPanel
        activeRow={activeRow}
        onJump={(row) => {
          setActiveRow(row);
          if (row !== null) {
            traceRef.current?.scrollToRow(row);
          }
        }}
        traceRef={traceRef}
      />
    </TabFrame>
  );
}

export function SessionDetailsTabDemo() {
  return (
    <TabFrame>
      <SessionDetailsPanel />
    </TabFrame>
  );
}

export function SessionActivityTabDemo() {
  return (
    <TabFrame>
      <SessionActivityPanel />
    </TabFrame>
  );
}
