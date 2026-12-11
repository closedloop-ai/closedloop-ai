import type { AgentSessionsDataSource } from "../agent-sessions-data-source";

export function inertAgentSessionsDataSource(
  scope = "inert"
): AgentSessionsDataSource {
  const refuse = (method: string) => () =>
    Promise.reject(
      new Error(`inertAgentSessionsDataSource: ${method} is unserved`)
    );
  return {
    scope,
    analytics: refuse("analytics"),
    detail: refuse("detail"),
    list: refuse("list"),
    listGroups: refuse("listGroups"),
    listPage: refuse("listPage"),
    pageData: refuse("pageData"),
    usage: refuse("usage"),
  };
}
