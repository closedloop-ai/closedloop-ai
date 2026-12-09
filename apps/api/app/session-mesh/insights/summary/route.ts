import { stableUtcDayWindow } from "@closedloop-ai/loops-api/stable-utc-window";
import { InsightsPeriod, InsightsScope } from "@repo/api/src/types/insights";
import { sessionMeshInsightsQueryValidator } from "@repo/api/src/types/session-mesh";
import type { SessionMeshImpactSummary } from "@repo/api/src/types/session-mesh-impact";
import {
  badRequestResponse,
  errorResponse,
  successResponse,
} from "@/lib/route-utils";
import { withSessionMeshAuth } from "../../auth";
import { sessionMeshImpactService } from "../../service/impact-summary";
import { isRetainedReportingWindow } from "../../service/reporting-window";

export const GET = withSessionMeshAuth<SessionMeshImpactSummary>(
  async ({ user }, request) => {
    try {
      const query = sessionMeshInsightsQueryValidator
        .strict()
        .safeParse(Object.fromEntries(request.nextUrl.searchParams));
      if (!query.success) {
        return badRequestResponse("Invalid Session Mesh Insights filters");
      }
      if (
        query.data.userId &&
        (query.data.scope === InsightsScope.Org ||
          query.data.userId !== user.id)
      ) {
        return badRequestResponse("Invalid Session Mesh Insights filters");
      }
      const days =
        query.data.period === InsightsPeriod.All
          ? 90
          : Number(query.data.period);
      const nominal = stableUtcDayWindow(days, new Date());
      const to = query.data.to ? new Date(query.data.to) : nominal.end;
      let from = nominal.start;
      if (query.data.from) {
        from = new Date(query.data.from);
      } else if (query.data.to) {
        from = new Date(to.getTime() - days * 86_400_000);
      }
      if (
        !isRetainedReportingWindow(from, to, new Date()) ||
        to > nominal.end
      ) {
        return badRequestResponse(
          "Insights window must be a valid range within the retained last 90 days"
        );
      }
      return successResponse(
        await sessionMeshImpactService.read(
          user.organizationId,
          { from, to },
          query.data.scope === InsightsScope.Org
            ? undefined
            : (query.data.userId ?? user.id)
        )
      );
    } catch (error) {
      return errorResponse("Failed to read Session Mesh insights", error);
    }
  }
);
