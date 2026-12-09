import { DesktopInsightsProvider } from "../insights/desktop-insights-provider";
import { DesktopDashboardPageViewed } from "./desktop-dashboard-page-viewed";
import { FirstLaunchDashboard } from "./first-launch-dashboard";

export function DashboardPage({ isActive = false }: { isActive?: boolean }) {
  return (
    <DesktopInsightsProvider>
      <DesktopDashboardPageViewed isActive={isActive} />
      <FirstLaunchDashboard />
    </DesktopInsightsProvider>
  );
}
