import type {
  InsightsPeriod,
  InsightsSection,
} from "@repo/api/src/types/insights";
import { InsightsScope } from "@repo/api/src/types/insights";
import type { SessionAnalyticsSection } from "@repo/api/src/types/session-analytics";
import type { User } from "@repo/api/src/types/user";
import { log } from "@repo/observability/log";
import type { NextRequest } from "next/server";
import {
  emitInsightsSectionLatency,
  emitInsightsSectionLatencySuppressed,
} from "@/lib/observability/insights-metrics";
import { insightsSectionLatencyThrottle } from "@/lib/observability/insights-section-latency-throttle";
import {
  errorResponse,
  parseQueryParams,
  successResponse,
} from "@/lib/route-utils";
import {
  authorizeTeamScopeRead,
  teamScopeRefusalResponse,
} from "@/lib/team-scope-policy";
import type { InsightsScopeContext } from "../service/scope";
import { insightsQueryValidator } from "../validators";

export function createInsightsHandler<TResponse>(config: {
  fetch: (
    ctx: InsightsScopeContext,
    period: InsightsPeriod
  ) => Promise<TResponse>;
  section: InsightsSection | SessionAnalyticsSection;
  errorMessage: string;
}) {
  return async (
    {
      user,
      clerkOrgId,
      clerkUserId,
    }: { user: User; clerkOrgId: string; clerkUserId: string },
    request: NextRequest
  ) => {
    const { params, errorResponse: paramsError } = parseQueryParams(
      request,
      insightsQueryValidator
    );
    if (paramsError) {
      return paramsError;
    }

    const correlation = {
      organizationId: user.organizationId,
      userId: user.id,
      scope: params.scope,
      teamId: params.scope === InsightsScope.Team ? params.teamId : undefined,
    };

    try {
      if (params.scope === InsightsScope.Team) {
        const teamScopeAllowed = await authorizeTeamScopeRead({
          organizationId: user.organizationId,
          userId: user.id,
          clerkOrgId,
          clerkUserId,
          teamId: params.teamId,
          requiresTeamScope: true,
        });
        const teamScopeRefusal = teamScopeRefusalResponse(teamScopeAllowed);
        if (teamScopeRefusal) {
          return teamScopeRefusal;
        }
      }
      const ctx: InsightsScopeContext = {
        ...correlation,
        clerkUserId,
        timeZone: params.timeZone,
      };
      const startedAtMs = Date.now();
      const result = await config.fetch(ctx, params.period);
      recordSectionLatency({
        organizationId: user.organizationId,
        section: config.section,
        period: params.period,
        scope: params.scope,
        durationMs: Date.now() - startedAtMs,
      });
      return successResponse(result);
    } catch (error) {
      log.error(`insights.${config.section}_failed`, { error, ...correlation });
      return errorResponse(config.errorMessage, error);
    }
  };
}

function recordSectionLatency(sample: {
  organizationId: string;
  section: InsightsSection | SessionAnalyticsSection;
  period: InsightsPeriod;
  scope: InsightsScope;
  durationMs: number;
}): void {
  const { organizationId, durationMs, ...parts } = sample;
  const now = Date.now();
  const decision = insightsSectionLatencyThrottle.record(
    organizationId,
    parts,
    now
  );
  if (decision.flushedSuppressedCount > 0) {
    emitInsightsSectionLatencySuppressed({
      ...parts,
      suppressedCount: decision.flushedSuppressedCount,
    });
  }
  if (decision.emit) {
    emitInsightsSectionLatency({
      ...parts,
      teamScoped: parts.scope === InsightsScope.Team,
      durationMs,
    });
  }
  insightsSectionLatencyThrottle.drainExpired(now);
}
