import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import { createSessionResolvedBranchLinks } from "@repo/app/agents/components/detail/session-linked-branches-fixture";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import SessionDetailPage from "@/app/(authenticated)/[orgSlug]/sessions/[id]/page";
import { LivePage } from "../live-page";
import { LIVE_ORG_SLUG } from "../live-route";
import {
  SESSION_DETAIL_ID,
  sessionDetailApiRoutes,
  sessionDetailFixture,
  sessionDetailRoutes,
} from "./session-detail-fixtures";

export function sessionRead(respond: FixtureRoute["respond"], status?: number) {
  return {
    appCore: {
      apiRoutes: [
        {
          method: "GET",
          path: `/agent-sessions/${SESSION_DETAIL_ID}`,
          respond,
          status,
        },
        ...sessionDetailApiRoutes,
      ] satisfies FixtureRoute[],
    },
  };
}

export function liveSessionParameters(
  session: AgentSessionDetail,
  tab: ArtifactDetailTab = ArtifactDetailTab.Sessions,
  enabledFlags: string[] = []
) {
  return {
    liveRoute: {
      path: `/${LIVE_ORG_SLUG}/sessions/${SESSION_DETAIL_ID}?tab=${tab}`,
      params: { id: SESSION_DETAIL_ID },
    },
    appCore: {
      apiRoutes: sessionDetailRoutes({ ...session, id: SESSION_DETAIL_ID }),
      enabledFlags,
    },
  };
}

export function liveBranchLinksParameters(names: readonly string[]) {
  const parameters = liveSessionParameters(
    sessionDetailFixture,
    ArtifactDetailTab.Details
  );
  return {
    ...parameters,
    appCore: {
      ...parameters.appCore,
      apiRoutes: [
        {
          method: "GET",
          path: "/artifact-links/resolved",
          respond: () =>
            createSessionResolvedBranchLinks(SESSION_DETAIL_ID, names),
        },
        ...parameters.appCore.apiRoutes,
      ] satisfies FixtureRoute[],
    },
  };
}

/** The Session route page the app ships, in the app frame. */
export function SessionRoutePage() {
  return (
    <LivePage activePath="/sessions">
      <SessionDetailPage />
    </LivePage>
  );
}

export function liveSessionDetailsParameters(
  session: AgentSessionDetail,
  enabledFlags: string[] = []
) {
  return liveSessionParameters(
    session,
    ArtifactDetailTab.Details,
    enabledFlags
  );
}
