import {
  DASHBOARD_PAGE_DESCRIPTION,
  DASHBOARD_PAGE_TITLE,
} from "@repo/app/insights/lib/dashboard-header-copy";
import { PageShell } from "../layout/page-shell";
import { DashboardLoading } from "./dashboard-loading";

export function DashboardFallback() {
  return (
    <PageShell
      description={DASHBOARD_PAGE_DESCRIPTION}
      fullWidth
      title={DASHBOARD_PAGE_TITLE}
    >
      <DashboardLoading />
    </PageShell>
  );
}
