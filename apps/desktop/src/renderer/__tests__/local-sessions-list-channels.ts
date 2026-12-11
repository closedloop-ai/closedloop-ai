import { vi } from "vitest";
import { readLocalSessionsListPage } from "../../shared/local-sessions-list-page";
import { emptySharedAgentSessionsListGroupsResult } from "../../shared/shared-agent-sessions-contract";
import type { DesktopApi } from "../types/desktop-api";

type AgentSessionsApi = DesktopApi["agentSessionsApi"];

export type LocalSessionsListPortStub = Partial<AgentSessionsApi> &
  Pick<AgentSessionsApi, "list" | "listPage" | "listGroups" | "pageData">;

const UNSPECIFIED_LIMIT = 25;

export function localSessionsListChannels(
  list: AgentSessionsApi["list"]
): Pick<AgentSessionsApi, "listPage" | "listGroups"> {
  return {
    listPage: vi.fn<AgentSessionsApi["listPage"]>(({ cursor, ...filters }) =>
      readLocalSessionsListPage(
        {
          filters,
          limit: filters.limit ?? UNSPECIFIED_LIMIT,
          ...(cursor === undefined ? {} : { cursor }),
        },
        list
      )
    ),
    listGroups: vi.fn<AgentSessionsApi["listGroups"]>(async () =>
      emptySharedAgentSessionsListGroupsResult()
    ),
  };
}
