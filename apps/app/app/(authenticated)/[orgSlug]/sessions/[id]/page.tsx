"use client";

import { useRouteParams } from "@repo/navigation/use-route-params";
import { SessionDetailContent } from "./session-detail-content";

export default function SessionDetailPage() {
  const params = useRouteParams();
  const sessionId = typeof params.id === "string" ? params.id : "";
  return <SessionDetailContent sessionId={sessionId} />;
}
