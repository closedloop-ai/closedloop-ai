import { Button } from "@closedloop-ai/design-system/components/ui/button";
import { EmptyState } from "@closedloop-ai/design-system/components/ui/empty-state";
import {
  SettingsPanelId,
  SettingsPanelIntent,
} from "@repo/api/src/types/settings-panel";
import { buildSettingsPanelRoute } from "@repo/api/src/types/settings-route-links";
import { SESSIONS_FILTERED_EMPTY_TITLE } from "@repo/app/agents/components/sessions/sessions-empty-state";
import { Link } from "@repo/navigation/link";
import { useOrgPath } from "@repo/navigation/use-org-path";
import { MonitorIcon } from "lucide-react";
import type { ReactNode } from "react";
import {
  DASHBOARD_SYNC_OFF_ACTION_LABEL,
  DASHBOARD_SYNC_OFF_DESCRIPTION,
} from "./dashboard-sync-off-copy";

/**
 * ISS-15114: the Dashboard body for {@link DesktopDashboardContent.SyncOff}, in
 * the same card frame as `DashboardRangeEmptyBody`, which the ticket keeps
 * untouched as the shared web body.
 */
export function DashboardSyncOffBody(): ReactNode {
  const orgPath = useOrgPath();
  return (
    <div
      className="flex min-h-[360px] flex-1 flex-col justify-center rounded-xl border border-border/70 bg-card"
      data-testid="dashboard-sync-off-empty"
    >
      <EmptyState
        action={
          <Button asChild variant="outline">
            <Link
              href={orgPath(
                buildSettingsPanelRoute({
                  panel: SettingsPanelId.ConnectedDevices,
                  intent: SettingsPanelIntent.SyncPolicy,
                })
              )}
            >
              {DASHBOARD_SYNC_OFF_ACTION_LABEL}
            </Link>
          </Button>
        }
        description={DASHBOARD_SYNC_OFF_DESCRIPTION}
        icon={MonitorIcon}
        size="compact"
        title={SESSIONS_FILTERED_EMPTY_TITLE}
      />
    </div>
  );
}
