const AGENTS_LAST_VISITED_KEY_PREFIX = "closedloop.app.agents.lastVisitedAt";

export function agentsLastVisitedKey(orgId: string | null): string {
  return orgId
    ? `${AGENTS_LAST_VISITED_KEY_PREFIX}.${orgId}`
    : AGENTS_LAST_VISITED_KEY_PREFIX;
}
