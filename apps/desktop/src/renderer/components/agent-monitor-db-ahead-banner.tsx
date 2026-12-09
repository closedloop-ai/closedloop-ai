import { Button } from "@closedloop-ai/design-system/components/ui/button";
import { TriangleAlert } from "lucide-react";
import { type ReactNode, useCallback } from "react";
import { useTerminalAgentMonitorStatus } from "../hooks/use-agent-monitor-status";

export const DB_AHEAD_BANNER_MESSAGE =
  "Agent Monitor history and cloud sync are unavailable. Your data was saved by a newer version of this app.";

export function AgentMonitorDbAheadBanner(): ReactNode {
  const status = useTerminalAgentMonitorStatus();

  const handleCheckForUpdate = useCallback(() => {
    window.desktopApi?.checkForUpdate?.().catch(() => undefined);
  }, []);

  if (!status?.dbAhead) {
    return null;
  }

  return (
    <div
      className="flex shrink-0 items-center justify-center gap-3 border-b bg-[var(--destructive)]/10 px-4 py-2 text-[var(--foreground)] text-sm"
      role="status"
    >
      <TriangleAlert
        aria-hidden="true"
        className="size-3.5 shrink-0 text-[var(--destructive)]"
      />
      <span className="min-w-0">{DB_AHEAD_BANNER_MESSAGE}</span>
      <Button
        className="shrink-0"
        onClick={handleCheckForUpdate}
        size="sm"
        variant="default"
      >
        Check for updates
      </Button>
    </div>
  );
}
