import {
  DashboardAiImpactSkeleton,
  DashboardStatsRowSkeleton,
} from "@repo/app/insights/components/overview/dashboard-skeletons";
import "@repo/app/shared/components/paged-list-loading.css";

export function DashboardLoading() {
  return (
    <div
      aria-hidden="true"
      className="flex list-loading-shimmer flex-col gap-5"
    >
      <DashboardStatsRowSkeleton />
      <DashboardAiImpactSkeleton />
    </div>
  );
}
