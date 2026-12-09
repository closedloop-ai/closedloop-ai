import { InsightsPeriod } from "@repo/api/src/types/insights";
import { SessionAnalyticsSection } from "@repo/api/src/types/session-analytics";
import type { TokenCapitalizationReportResponse } from "@repo/api/src/types/token-capitalization";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { isFeatureFlagEnabledForAnyIdentity } from "@/lib/feature-flag-identity";
import { TOKEN_CAPITALIZATION_REPORT_SERVER_FLAG } from "@/lib/feature-flags/server-feature-flags";
import { badRequestResponse, notFoundResponse } from "@/lib/route-utils";
import { createInsightsHandler } from "../lib/route-handler";
import { fetchTokenCapitalization } from "../token-capitalization";

const handleTokenCapitalization = createInsightsHandler({
  fetch: (ctx, period) => fetchTokenCapitalization(ctx, period),
  section: SessionAnalyticsSection.TokenCapitalization,
  errorMessage: "Failed to fetch token capitalization report",
});

export const GET = withAnyAuth<
  TokenCapitalizationReportResponse,
  "/insights/token-capitalization"
>(async (auth, request) => {
  const enabled = await isFeatureFlagEnabledForAnyIdentity(
    TOKEN_CAPITALIZATION_REPORT_SERVER_FLAG,
    { userId: auth.user.id, clerkUserId: auth.clerkUserId },
    "insights.token_capitalization_feature_flag_unavailable"
  );
  if (!enabled) {
    return notFoundResponse("Token capitalization report");
  }
  if (request.nextUrl.searchParams.get("period") === InsightsPeriod.All) {
    return badRequestResponse("period must be a bounded window");
  }
  return handleTokenCapitalization(auth, request);
});
