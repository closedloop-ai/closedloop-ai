import { buildUserColor } from "@repo/api/src/agent-session-user-color";
import type { BasicUser } from "@repo/api/src/types/user";
import type { SharedAgentSessionListItem } from "../../shared/shared-agent-sessions-contract.js";
import { resolveOwner } from "./org-directory-cache.js";

export function buildLocalSessionPeople(
  userId: string | null | undefined,
  orgDirectory: ReadonlyMap<string, BasicUser>
): Pick<
  SharedAgentSessionListItem,
  "assignee" | "createdBy" | "user" | "userColor"
> {
  const owner = resolveOwner(userId, orgDirectory);
  return {
    user: owner,
    userColor: buildUserColor(owner),
    ...(owner ? { assignee: owner, createdBy: owner } : {}),
  };
}
