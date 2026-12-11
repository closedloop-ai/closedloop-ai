import {
  DOCUMENT_ROUTE_PREFIX,
  LEGACY_TYPE_ROUTE_PREFIXES,
} from "@repo/api/src/types/document";
import {
  SETTINGS_PANEL_PARAM,
  SettingsPanelId,
} from "@repo/api/src/types/settings-panel";
import { normalizeAgentSlug } from "@repo/app/agents/lib/agent-slug-label";
import { MY_ARTIFACTS_NAV_PATH } from "@repo/app/shared/lib/my-artifacts-nav";
import {
  type NavReferrerSurface,
  withNavReferrer,
} from "@repo/app/shared/lib/nav-referrer";
import {
  SHELL_CANONICAL_LANDING_ROUTE_ID,
  ShellNavigationRouteId,
} from "@repo/app/shared/lib/shell-navigation-contract";
import { parsePath } from "@repo/navigation/href-store";
import type { RouteParams } from "@repo/navigation/navigation-adapter";

export const NavId = {
  Dashboard: "dashboard",
  Inbox: "inbox",
  Sessions: "sessions",
  Branches: "branches",
  Documents: "documents",
  Agents: "agents",
  Issues: "issues",
  Insights: "insights",
  Diagnostics: "diagnostics",
  Settings: "settings",
  Help: "help",
} as const;
export type NavId = (typeof NavId)[keyof typeof NavId];

export const DESKTOP_SHELL_ROUTE_NAV_IDS = {
  [ShellNavigationRouteId.Dashboard]: NavId.Dashboard,
  [ShellNavigationRouteId.Sessions]: NavId.Sessions,
  [ShellNavigationRouteId.Branches]: NavId.Branches,
  [ShellNavigationRouteId.Inbox]: NavId.Inbox,
  [ShellNavigationRouteId.MyIssues]: null,
  [ShellNavigationRouteId.Insights]: NavId.Insights,
  [ShellNavigationRouteId.Documents]: NavId.Documents,
  [ShellNavigationRouteId.Issues]: NavId.Issues,
  [ShellNavigationRouteId.Agents]: NavId.Agents,
  [ShellNavigationRouteId.MyTasks]: null,
  [ShellNavigationRouteId.LostWork]: null,
  [ShellNavigationRouteId.TokenOpsWaste]: null,
  [ShellNavigationRouteId.TokenCapitalization]: null,
  [ShellNavigationRouteId.Diagnostics]: NavId.Diagnostics,
  [ShellNavigationRouteId.Settings]: NavId.Settings,
  [ShellNavigationRouteId.Help]: NavId.Help,
} as const satisfies Record<ShellNavigationRouteId, NavId | null>;

export const DESKTOP_CANONICAL_LANDING_NAV_ID =
  DESKTOP_SHELL_ROUTE_NAV_IDS[SHELL_CANONICAL_LANDING_ROUTE_ID];

export const DEFAULT_NAV_ID: NavId = DESKTOP_CANONICAL_LANDING_NAV_ID;

export type RouteMatch =
  | { kind: "nav"; navId: NavId; params: RouteParams }
  | { kind: "session-detail"; sessionId: string; params: RouteParams }
  | { kind: "branch-detail"; branchId: string; params: RouteParams }
  | { kind: "document-detail"; slug: string; params: RouteParams }
  | { kind: "agent-detail"; agentSlug: string; params: RouteParams }
  | {
      kind: "project-context";
      teamId: string;
      projectId?: string;
      archived: boolean;
      params: RouteParams;
    };

export function matchRoute(path: string): RouteMatch | null {
  if (path === "/") {
    return { kind: "nav", navId: DEFAULT_NAV_ID, params: {} };
  }
  for (const definition of ROUTE_DEFINITIONS) {
    const params = matchPattern(definition.pattern, path);
    if (params) {
      return definition.toMatch(params);
    }
  }
  return null;
}

export function hrefForNavId(navId: NavId): string {
  return `/${navId}`;
}

export function sessionDetailHref(sessionId: string): string {
  return `/sessions/${encodeURIComponent(sessionId)}`;
}

export function branchDetailHref(
  branchId: string,
  from?: NavReferrerSurface
): string {
  const href = `/branches/${encodeURIComponent(branchId)}`;
  return from ? withNavReferrer(href, from) : href;
}

export function agentDetailHref(slug: string): string {
  return `/agents/${encodeURIComponent(slug)}`;
}

export const HELP_PAGE_PARAM = "page";
export const HELP_HEADING_PARAM = "heading";

export function helpPageHref(path: string, headingSlug?: string): string {
  const params = new URLSearchParams({ [HELP_PAGE_PARAM]: path });
  if (headingSlug) {
    params.set(HELP_HEADING_PARAM, headingSlug);
  }
  return `${hrefForNavId(NavId.Help)}?${params.toString()}`;
}

export const SETTINGS_TAB_PARAM = "tab";

export function normalizeRouteHref(href: string): string {
  const path = parsePath(href);
  const alias = settingsAliasParamFromPath(path);
  if (alias === null) {
    return href;
  }
  const params = new URLSearchParams(href.slice(path.length + 1));
  for (const settingsParam of SETTINGS_ROUTE_PARAM_NAMES) {
    params.delete(settingsParam);
  }
  params.set(alias.param, alias.value);
  return `${hrefForNavId(NavId.Settings)}?${params.toString()}`;
}

function isNavId(value: string | null): value is NavId {
  return value !== null && (NAV_IDS as readonly string[]).includes(value);
}

export function normalizeNavId(value: string | null): NavId {
  if (value === "analytics") {
    return NavId.Insights;
  }
  if (value === "skills" || value === "tools" || value === "subagents") {
    return NavId.Agents;
  }
  return isNavId(value) ? value : DEFAULT_NAV_ID;
}

export function hashToHrefEntries(rawHash: string): string[] {
  const hash = rawHash.startsWith("#") ? rawHash.slice(1) : rawHash;
  if (hash === "") {
    return [hrefForNavId(DEFAULT_NAV_ID)];
  }
  if (hash.startsWith("/")) {
    return [normalizeRouteHref(hash)];
  }
  const legacyParams = new URLSearchParams(hash);
  const tabHref = hrefForNavId(normalizeNavId(legacyParams.get("tab")));
  const sessionId = legacyParams.get("sessionId");
  if (sessionId) {
    return [tabHref, sessionDetailHref(sessionId)];
  }
  return [tabHref];
}

const NAV_IDS: readonly NavId[] = Object.values(NavId);

type RouteDefinition = {
  pattern: string;
  toMatch: (params: Record<string, string>) => RouteMatch;
};

const ROUTE_DEFINITIONS: RouteDefinition[] = [
  {
    pattern: "/teams/:teamId/projects",
    toMatch: (params) => ({
      kind: "project-context",
      teamId: params.teamId,
      archived: false,
      params,
    }),
  },
  {
    pattern: "/teams/:teamId/projects/archived",
    toMatch: (params) => ({
      kind: "project-context",
      teamId: params.teamId,
      archived: true,
      params,
    }),
  },
  {
    pattern: "/teams/:teamId/projects/:projectId",
    toMatch: (params) => ({
      kind: "project-context",
      teamId: params.teamId,
      projectId: params.projectId,
      archived: false,
      params,
    }),
  },
  ...documentRouteDefinitions(),
  {
    pattern: "/sessions/:id",
    toMatch: (params) => ({
      kind: "session-detail",
      sessionId: params.id,
      params,
    }),
  },
  {
    pattern: "/branches/:id",
    toMatch: (params) => ({
      kind: "branch-detail",
      branchId: params.id,
      params,
    }),
  },
  {
    pattern: "/build/:id",
    toMatch: (params) => ({
      kind: "branch-detail",
      branchId: params.id,
      params,
    }),
  },
  {
    pattern: "/agents/:id",
    toMatch: (params) => ({
      kind: "agent-detail",
      agentSlug: normalizeAgentSlug(params.id),
      params,
    }),
  },
  {
    pattern: "/kanban",
    toMatch: () => ({ kind: "nav", navId: NavId.Sessions, params: {} }),
  },
  {
    pattern: "/my-tasks",
    toMatch: () => ({ kind: "nav", navId: NavId.Sessions, params: {} }),
  },
  {
    pattern: MY_ARTIFACTS_NAV_PATH,
    toMatch: () => ({ kind: "nav", navId: NavId.Sessions, params: {} }),
  },
  {
    pattern: "/analytics",
    toMatch: () => ({ kind: "nav", navId: NavId.Insights, params: {} }),
  },
  {
    pattern: "/skills",
    toMatch: () => ({ kind: "nav", navId: NavId.Agents, params: {} }),
  },
  {
    pattern: "/tools",
    toMatch: () => ({ kind: "nav", navId: NavId.Agents, params: {} }),
  },
  {
    pattern: "/subagents",
    toMatch: () => ({ kind: "nav", navId: NavId.Agents, params: {} }),
  },
  ...NAV_IDS.map<RouteDefinition>((navId) => ({
    pattern: hrefForNavId(navId),
    toMatch: () => ({ kind: "nav", navId, params: {} }),
  })),
];

function matchPattern(
  pattern: string,
  path: string
): Record<string, string> | null {
  const patternSegments = pattern.split("/");
  const pathSegments = path.split("/");
  if (patternSegments.length !== pathSegments.length) {
    return null;
  }
  const params: Record<string, string> = {};
  for (let i = 0; i < patternSegments.length; i += 1) {
    const patternSegment = patternSegments[i];
    const pathSegment = pathSegments[i];
    if (patternSegment.startsWith(":")) {
      const decoded = decodeSegment(pathSegment);
      if (decoded === null || decoded === "") {
        return null;
      }
      params[patternSegment.slice(1)] = decoded;
    } else if (patternSegment !== pathSegment) {
      return null;
    }
  }
  return params;
}

function decodeSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

function settingsAliasParamFromPath(path: string): SettingsAliasParam | null {
  if (path === "/settings/account") {
    return { param: SETTINGS_TAB_PARAM, value: "account" };
  }
  if (
    path === "/settings/security" ||
    path === "/settings/relay-gateway" ||
    path === "/settings/relay" ||
    path === "/settings/gateway" ||
    path === "/settings/compute-targets" ||
    path === "/settings/cli-tools" ||
    path === "/settings/binary-paths"
  ) {
    return {
      param: SETTINGS_PANEL_PARAM,
      value: SettingsPanelId.DesktopApp,
    };
  }
  return null;
}

type SettingsAliasParam = {
  param: typeof SETTINGS_TAB_PARAM | typeof SETTINGS_PANEL_PARAM;
  value: string;
};

const SETTINGS_ROUTE_PARAM_NAMES: readonly SettingsAliasParam["param"][] =
  Object.freeze([SETTINGS_TAB_PARAM, SETTINGS_PANEL_PARAM]);

export const RECORD_ID_ROUTE_PATTERNS: readonly string[] =
  ROUTE_DEFINITIONS.map(({ pattern }) => pattern).filter((pattern) =>
    pattern.includes("/:")
  );

function documentRouteDefinitions(): RouteDefinition[] {
  return [
    DOCUMENT_ROUTE_PREFIX,
    ...Object.values(LEGACY_TYPE_ROUTE_PREFIXES).flat(),
  ].map<RouteDefinition>((prefix) => ({
    pattern: `/${prefix}/:slug`,
    toMatch: (params) => ({
      kind: "document-detail",
      slug: params.slug,
      params,
    }),
  }));
}
