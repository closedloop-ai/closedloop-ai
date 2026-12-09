import type {
  AgentSessionAnalytics,
  AgentSessionListResponse,
  AgentSessionUsageSummary,
} from "@repo/api/src/types/agent-session";
import { encodeBranchId } from "@repo/api/src/types/branch";
import { populatedAgentSessionDetailFixture } from "@repo/app/agents/components/detail/agent-session-detail-fixtures";
import { DesktopAuthStatus } from "../../../shared/contracts";
import { DesktopAppCoreProvider } from "../../shared-agent-sessions/desktop-app-core-provider";
import { SessionDetailView } from "./SessionDetailView";

const STORY_SESSION_ID = "desktop-session-detail-story";
const STORY_REPO_FULL_NAME = "closedloop-ai/closedloop-ai";
const STORY_BRANCH_NAME = "fea-1707";
const STORY_BRANCH_ID = encodeBranchId({
  branchName: STORY_BRANCH_NAME,
  repoFullName: STORY_REPO_FULL_NAME,
});
type SessionDetailViewStoryArgs = Parameters<typeof SessionDetailView>[0];

const meta = {
  title: "Surfaces v1.0/Sessions/Session Detail (Desktop Shell)",
  tags: ["deprecated"],
  component: SessionDetailView,
  parameters: {
    layout: "fullscreen",
  },
};

export default meta;

export const TraceCommentBoundary = {
  args: {
    backHref: "/sessions",
    sessionId: STORY_SESSION_ID,
  },
  render: (args: SessionDetailViewStoryArgs) => {
    installDesktopApiFixture();
    pinConnectivity(true);

    return (
      <DesktopAppCoreProvider>
        <div className="flex h-screen min-h-0 flex-col overflow-hidden bg-background">
          <SessionDetailView {...args} />
        </div>
      </DesktopAppCoreProvider>
    );
  },
};

export const BranchRowLinked = {
  args: {
    backHref: "/sessions",
    sessionId: STORY_SESSION_ID,
  },
  render: (args: SessionDetailViewStoryArgs) => {
    installDesktopApiFixture({ branchArtifactId: STORY_BRANCH_ID });
    pinConnectivity(true);

    return (
      <DesktopAppCoreProvider>
        <div className="flex h-screen min-h-0 flex-col overflow-hidden bg-background">
          <SessionDetailView {...args} />
        </div>
      </DesktopAppCoreProvider>
    );
  },
};

export const BranchRowWithheldOffline = {
  args: {
    backHref: "/sessions",
    sessionId: STORY_SESSION_ID,
  },
  render: (args: SessionDetailViewStoryArgs) => {
    installDesktopApiFixture({
      authenticated: true,
      branchArtifactId: STORY_BRANCH_ID,
    });
    pinConnectivity(false);

    return (
      <DesktopAppCoreProvider>
        <div className="flex h-screen min-h-0 flex-col overflow-hidden bg-background">
          <SessionDetailView {...args} />
        </div>
      </DesktopAppCoreProvider>
    );
  },
};

function pinConnectivity(isOnline: boolean) {
  Object.defineProperty(navigator, "onLine", {
    configurable: true,
    get: () => isOnline,
  });
}

function installDesktopApiFixture(
  options: { authenticated?: boolean; branchArtifactId?: string } = {}
) {
  const session = {
    ...populatedAgentSessionDetailFixture,
    id: STORY_SESSION_ID,
    externalSessionId: STORY_SESSION_ID,
    name: "Desktop trace comment boundary",
    ...(options.branchArtifactId
      ? { branchArtifactId: options.branchArtifactId }
      : {}),
  };

  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      agentSessionsApi: {
        analytics: async () => agentSessionAnalytics(),
        detail: async (id: string) =>
          id === STORY_SESSION_ID ? session : null,
        list: async () => agentSessionList(),
        usage: async () => agentSessionUsage(),
      },
      getDesktopAuthState: async () =>
        options.authenticated
          ? {
              organizationId: "story-org",
              status: DesktopAuthStatus.Authenticated,
              userId: "story-user",
            }
          : {
              organizationId: null,
              status: DesktopAuthStatus.SignedOut,
              userId: null,
            },
      onDbChanged: () => () => undefined,
    },
  });
}

function agentSessionList(): AgentSessionListResponse {
  return {
    items: [],
    total: 0,
    viewerScope: "self",
  };
}

function agentSessionUsage(): AgentSessionUsageSummary {
  return {
    apiEstimatedCost: 0,
    byHarness: [],
    byModel: [],
    byRepository: [],
    byUser: [],
    earliestSessionAt: null,
    latestSessionAt: null,
    lastSyncTargets: [],
    subscriptionEstimatedCost: 0,
    totalCacheReadTokens: 0,
    totalCacheWriteTokens: 0,
    totalEstimatedCost: 0,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalSessions: 0,
    viewerScope: "self",
  };
}

function agentSessionAnalytics(): AgentSessionAnalytics {
  return {
    byAgentType: [],
    byProject: [],
    byRepository: [],
    byTool: [],
    viewerScope: "self",
  };
}
