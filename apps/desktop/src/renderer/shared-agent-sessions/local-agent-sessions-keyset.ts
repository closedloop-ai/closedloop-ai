import type { AgentSessionListItem } from "@repo/api/src/types/agent-session";
import type { AgentSessionKeysetListPage } from "@repo/api/src/types/agent-session-list-contract";
import type { ListPageGroups } from "@repo/api/src/types/list-page-contract";
import { normalizeDisplayedSessionStatus } from "@repo/api/src/types/session-status";
import type { AgentSessionsKeysetRequest } from "@repo/app/agents/data-source/agent-sessions-keyset";
import { ApiError } from "@repo/app/shared/api/api-error";
import type {
  LocalSessionsListPageRefusal,
  LocalSessionsListPageResult,
} from "../../shared/local-sessions-list-page";
import type { SharedAgentSessionsListGroupsResult } from "../../shared/shared-agent-sessions-contract";

const LOCAL_KEYSET_REFUSAL_STATUS = 400;

export async function readLocalAgentSessionsKeysetPage(
  readPage: (
    request: AgentSessionsKeysetRequest
  ) => Promise<LocalSessionsListPageResult<AgentSessionListItem>>,
  request: AgentSessionsKeysetRequest
): Promise<AgentSessionKeysetListPage> {
  const result = await readPage(request);
  if ("refused" in result) {
    throw refusalError(result.refused);
  }
  return {
    ...result.page,
    items: result.page.items.map((item) => ({
      ...item,
      status: normalizeDisplayedSessionStatus(item.status),
    })),
  };
}

export async function readLocalAgentSessionsKeysetGroups(
  readGroups: () => Promise<SharedAgentSessionsListGroupsResult>
): Promise<ListPageGroups> {
  const result = await readGroups();
  if ("refused" in result) {
    throw refusalError(result.refused);
  }
  return result.groups;
}

function refusalError(refused: LocalSessionsListPageRefusal): ApiError {
  return new ApiError(
    `list query refused (${refused})`,
    LOCAL_KEYSET_REFUSAL_STATUS,
    refused
  );
}
