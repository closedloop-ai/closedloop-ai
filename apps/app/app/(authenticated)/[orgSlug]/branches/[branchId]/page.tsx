"use client";

import { useRouteParams } from "@repo/navigation/use-route-params";
import { BranchDetailContent } from "./branch-detail-content";

export default function BranchDetailRoutePage() {
  const params = useRouteParams();
  const branchId = typeof params.branchId === "string" ? params.branchId : "";
  return <BranchDetailContent branchId={branchId} />;
}
