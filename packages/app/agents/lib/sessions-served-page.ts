import {
  AgentSessionListCapability,
  type AgentSessionListPageInfo,
} from "@repo/api/src/types/agent-session-list-contract";

export function resolveSessionsServedPage({
  expectedLimit,
  isPlaceholderPage,
  isServerDriven,
  pageInfo,
}: {
  expectedLimit: number;
  isPlaceholderPage: boolean;
  isServerDriven: boolean;
  pageInfo: AgentSessionListPageInfo | null | undefined;
}): number | null {
  const describesTheseRows = isServerDriven && !isPlaceholderPage;
  if (!describesTheseRows || pageInfo === undefined || pageInfo === null) {
    return null;
  }
  const { capability, limit, offset } = pageInfo;
  const usable =
    capability === AgentSessionListCapability.ServerPaginationV1 &&
    Number.isSafeInteger(limit) &&
    limit > 0 &&
    limit === expectedLimit &&
    Number.isSafeInteger(offset) &&
    offset >= 0 &&
    offset % limit === 0;
  return usable ? offset / limit : null;
}
