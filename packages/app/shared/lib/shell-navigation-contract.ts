import { AGENTS_NAV_FLAG_KEY } from "@repo/api/src/types/agents-nav-flag";
import { HELP_COMPLETE_SURFACE_FLAG_KEY } from "@repo/api/src/types/help-complete-surface-flag";
import { INBOX_NAV_FLAG_KEY } from "@repo/api/src/types/inbox-nav-flag";
import { INSIGHTS_FEATURE_FLAG_KEY } from "@repo/api/src/types/insights";
import {
  LOST_WORK_NAV_FEATURE_FLAG_KEY,
  MY_ARTIFACTS_NAV_FEATURE_FLAG_KEY,
  TOKEN_CAPITALIZATION_FEATURE_FLAG_KEY,
  TOKENOPS_WASTE_NAV_FEATURE_FLAG_KEY,
  YOUR_TEAMS_NAV_FEATURE_FLAG_KEY,
} from "./feature-flags";
import { MY_ARTIFACTS_NAV_LABEL } from "./my-artifacts-nav";

export const SHELL_INSIGHTS_NAV_GATE_KEY = INSIGHTS_FEATURE_FLAG_KEY;
export const SHELL_AGENTS_NAV_GATE_KEY = AGENTS_NAV_FLAG_KEY;
export const SHELL_DESKTOP_LABS_NAV_GATE_KEY = "labsNav" as const;
export const SHELL_DESKTOP_DOCS_HELP_NAV_GATE_KEY = "docsHelp" as const;

export const ShellNavigationRouteId = {
  Dashboard: "dashboard",
  Sessions: "sessions",
  Branches: "branches",
  Inbox: "inbox",
  MyIssues: "my-issues",
  Insights: "insights",
  Documents: "documents",
  Issues: "issues",
  Agents: "agents",
  MyTasks: "my-tasks",
  LostWork: "lost-work",
  TokenOpsWaste: "tokenops-waste",
  TokenCapitalization: "token-capitalization",
  Diagnostics: "diagnostics",
  Settings: "settings",
  Help: "help",
} as const;
export type ShellNavigationRouteId =
  (typeof ShellNavigationRouteId)[keyof typeof ShellNavigationRouteId];

export const ShellNavigationGroupId = {
  Primary: "primary",
  Artifacts: "artifacts",
  YourTeams: "your-teams",
  Labs: "labs",
  LabsArtifacts: "labs-artifacts",
  LabsFooter: "labs-footer",
  Gateway: "gateway",
  Account: "account",
} as const;
export type ShellNavigationGroupId =
  (typeof ShellNavigationGroupId)[keyof typeof ShellNavigationGroupId];

export const ShellNavigationItemId = {
  Dashboard: "dashboard",
  Sessions: "sessions",
  Branches: "branches",
  Inbox: "inbox",
  MyIssues: "my-issues",
  Insights: "insights",
  Documents: "documents",
  Issues: "issues",
  Agents: "agents",
  MyTasks: "my-tasks",
  LostWork: "lost-work",
  TokenOpsWaste: "tokenops-waste",
  TokenCapitalization: "token-capitalization",
  Diagnostics: "diagnostics",
  Settings: "settings",
  Help: "help",
  Search: "search",
  Teams: "teams",
  TeamFavorites: "team-favorites",
  DevMode: "dev-mode",
} as const;
export type ShellNavigationItemId =
  (typeof ShellNavigationItemId)[keyof typeof ShellNavigationItemId];

export const ShellNavigationItemKind = {
  Route: "route",
  Control: "control",
  DynamicSection: "dynamic-section",
} as const;
export type ShellNavigationItemKind =
  (typeof ShellNavigationItemKind)[keyof typeof ShellNavigationItemKind];

export const ShellNavigationIconToken = {
  Agents: "agents",
  Branches: "branches",
  Dashboard: "dashboard",
  DevMode: "dev-mode",
  Diagnostics: "diagnostics",
  Documents: "documents",
  Help: "help",
  Inbox: "inbox",
  Insights: "insights",
  Issues: "issues",
  LostWork: "lost-work",
  MyIssues: "my-issues",
  MyTasks: "my-tasks",
  Search: "search",
  Sessions: "sessions",
  Settings: "settings",
  Teams: "teams",
  TokenCapitalization: "token-capitalization",
  TokenOpsWaste: "tokenops-waste",
} as const;
export type ShellNavigationIconToken =
  (typeof ShellNavigationIconToken)[keyof typeof ShellNavigationIconToken];

export const ShellTourTargetId = {
  DashboardNav: "dashboard-nav",
  ArtifactsNav: "artifacts-nav",
  LabsNav: "labs-nav",
  SessionsNav: "sessions-nav",
  BranchesNav: "branches-nav",
  WorkspaceHeader: "workspace-header",
  SidebarFooter: "sidebar-footer",
  ContentBanner: "content-banner",
} as const;
export type ShellTourTargetId =
  (typeof ShellTourTargetId)[keyof typeof ShellTourTargetId];

export const ShellExtensionSlot = {
  WorkspaceHeader: "workspace-header",
  SidebarFooter: "sidebar-footer",
  ContentBanner: "content-banner",
  Overlay: "overlay",
} as const;
export type ShellExtensionSlot =
  (typeof ShellExtensionSlot)[keyof typeof ShellExtensionSlot];

export const ShellNavigationGateKind = {
  WebFeatureFlag: "web-feature-flag",
  DesktopLabsContainer: "desktop-labs-container",
  DesktopLabsItem: "desktop-labs-item",
} as const;
export type ShellNavigationGateKind =
  (typeof ShellNavigationGateKind)[keyof typeof ShellNavigationGateKind];

export const ShellNavigationSurface = {
  Web: "web",
  Desktop: "desktop",
} as const;
export type ShellNavigationSurface =
  (typeof ShellNavigationSurface)[keyof typeof ShellNavigationSurface];

export type ShellNavigationGroupDescriptor = {
  readonly id: ShellNavigationGroupId;
  readonly label: string;
  readonly parentId?: ShellNavigationGroupId;
  readonly gates?: ShellNavigationSurfaceGateMap;
};

export type ShellNavigationGateDescriptor = {
  readonly kind: ShellNavigationGateKind;
  readonly key?: string;
};

export type ShellNavigationSurfaceGateMap = Partial<
  Record<ShellNavigationSurface, readonly ShellNavigationGateDescriptor[]>
>;

export type ShellNavigationItemDescriptor = {
  readonly id: ShellNavigationItemId;
  readonly kind: ShellNavigationItemKind;
  readonly label: string;
  readonly groupId: ShellNavigationGroupId;
  readonly iconToken: ShellNavigationIconToken;
  readonly routeId?: ShellNavigationRouteId;
  readonly tourTargetId?: ShellTourTargetId;
  readonly gates?: ShellNavigationSurfaceGateMap;
};

export type ShellExtensionTargetId =
  | ShellNavigationGroupId
  | ShellNavigationItemId
  | ShellTourTargetId;

export type ShellExtensionProvider = {
  readonly id: string;
  readonly slot: string;
  readonly targetId?: string;
  readonly enabled?: boolean;
  readonly order?: number;
};

export type ResolvedShellExtensionProvider = Omit<
  ShellExtensionProvider,
  "slot" | "targetId"
> & {
  readonly slot: ShellExtensionSlot;
  readonly targetId?: ShellExtensionTargetId;
};

export const SHELL_NAVIGATION_GROUPS: readonly ShellNavigationGroupDescriptor[] =
  [
    { id: ShellNavigationGroupId.Primary, label: "Primary" },
    { id: ShellNavigationGroupId.Artifacts, label: "Artifacts" },
    { id: ShellNavigationGroupId.YourTeams, label: "Teams" },
    {
      id: ShellNavigationGroupId.Labs,
      label: "Labs",
      gates: {
        [ShellNavigationSurface.Web]: [],
        [ShellNavigationSurface.Desktop]: [desktopLabsContainerGate()],
      },
    },
    {
      id: ShellNavigationGroupId.LabsArtifacts,
      label: "Artifacts",
      parentId: ShellNavigationGroupId.Labs,
    },
    {
      id: ShellNavigationGroupId.LabsFooter,
      label: "Footer",
      parentId: ShellNavigationGroupId.Labs,
    },
    { id: ShellNavigationGroupId.Gateway, label: "Gateway" },
    { id: ShellNavigationGroupId.Account, label: "Account" },
  ] as const;

export const SHELL_NAVIGATION_ITEMS: readonly ShellNavigationItemDescriptor[] =
  [
    {
      id: ShellNavigationItemId.Dashboard,
      kind: ShellNavigationItemKind.Route,
      label: "Dashboard",
      groupId: ShellNavigationGroupId.Primary,
      iconToken: ShellNavigationIconToken.Dashboard,
      routeId: ShellNavigationRouteId.Dashboard,
      tourTargetId: ShellTourTargetId.DashboardNav,
    },
    {
      id: ShellNavigationItemId.Documents,
      kind: ShellNavigationItemKind.Route,
      label: "Documents",
      groupId: ShellNavigationGroupId.Artifacts,
      iconToken: ShellNavigationIconToken.Documents,
      routeId: ShellNavigationRouteId.Documents,
    },
    {
      id: ShellNavigationItemId.Issues,
      kind: ShellNavigationItemKind.Route,
      label: "Issues",
      groupId: ShellNavigationGroupId.Artifacts,
      iconToken: ShellNavigationIconToken.Issues,
      routeId: ShellNavigationRouteId.Issues,
    },
    {
      id: ShellNavigationItemId.Sessions,
      kind: ShellNavigationItemKind.Route,
      label: "Sessions",
      groupId: ShellNavigationGroupId.Artifacts,
      iconToken: ShellNavigationIconToken.Sessions,
      routeId: ShellNavigationRouteId.Sessions,
      tourTargetId: ShellTourTargetId.SessionsNav,
    },
    {
      id: ShellNavigationItemId.Branches,
      kind: ShellNavigationItemKind.Route,
      label: "Branches",
      groupId: ShellNavigationGroupId.Artifacts,
      iconToken: ShellNavigationIconToken.Branches,
      routeId: ShellNavigationRouteId.Branches,
      tourTargetId: ShellTourTargetId.BranchesNav,
    },
    {
      id: ShellNavigationItemId.Search,
      kind: ShellNavigationItemKind.Control,
      label: "Search",
      groupId: ShellNavigationGroupId.Labs,
      iconToken: ShellNavigationIconToken.Search,
    },
    {
      id: ShellNavigationItemId.Inbox,
      kind: ShellNavigationItemKind.Route,
      label: "Inbox",
      groupId: ShellNavigationGroupId.Primary,
      iconToken: ShellNavigationIconToken.Inbox,
      routeId: ShellNavigationRouteId.Inbox,
      gates: {
        [ShellNavigationSurface.Web]: [webFeatureFlagGate(INBOX_NAV_FLAG_KEY)],
        [ShellNavigationSurface.Desktop]: [
          desktopLabsItemGate(INBOX_NAV_FLAG_KEY),
        ],
      },
    },
    {
      id: ShellNavigationItemId.MyTasks,
      kind: ShellNavigationItemKind.Route,
      label: MY_ARTIFACTS_NAV_LABEL,
      groupId: ShellNavigationGroupId.Primary,
      iconToken: ShellNavigationIconToken.MyTasks,
      routeId: ShellNavigationRouteId.MyTasks,
      gates: ownKeyNavGates(MY_ARTIFACTS_NAV_FEATURE_FLAG_KEY),
    },
    {
      id: ShellNavigationItemId.MyIssues,
      kind: ShellNavigationItemKind.Route,
      label: "My Issues",
      groupId: ShellNavigationGroupId.Labs,
      iconToken: ShellNavigationIconToken.MyIssues,
      routeId: ShellNavigationRouteId.MyIssues,
    },
    {
      id: ShellNavigationItemId.Insights,
      kind: ShellNavigationItemKind.Route,
      label: "Insights",
      groupId: ShellNavigationGroupId.Labs,
      iconToken: ShellNavigationIconToken.Insights,
      routeId: ShellNavigationRouteId.Insights,
      gates: {
        [ShellNavigationSurface.Web]: [
          webFeatureFlagGate(INSIGHTS_FEATURE_FLAG_KEY),
        ],
        [ShellNavigationSurface.Desktop]: [desktopLabsContainerGate()],
      },
    },
    {
      id: ShellNavigationItemId.Agents,
      kind: ShellNavigationItemKind.Route,
      label: "Agents",
      groupId: ShellNavigationGroupId.Artifacts,
      iconToken: ShellNavigationIconToken.Agents,
      routeId: ShellNavigationRouteId.Agents,
      gates: {
        [ShellNavigationSurface.Web]: [webFeatureFlagGate(AGENTS_NAV_FLAG_KEY)],
        [ShellNavigationSurface.Desktop]: [
          desktopLabsItemGate(AGENTS_NAV_FLAG_KEY),
        ],
      },
    },
    {
      id: ShellNavigationItemId.Teams,
      kind: ShellNavigationItemKind.DynamicSection,
      label: "Teams",
      groupId: ShellNavigationGroupId.YourTeams,
      iconToken: ShellNavigationIconToken.Teams,
      gates: ownKeyNavGates(YOUR_TEAMS_NAV_FEATURE_FLAG_KEY),
    },
    {
      id: ShellNavigationItemId.TeamFavorites,
      kind: ShellNavigationItemKind.DynamicSection,
      label: "Favorites",
      groupId: ShellNavigationGroupId.YourTeams,
      iconToken: ShellNavigationIconToken.Teams,
      gates: ownKeyNavGates(YOUR_TEAMS_NAV_FEATURE_FLAG_KEY),
    },
    {
      id: ShellNavigationItemId.DevMode,
      kind: ShellNavigationItemKind.Control,
      label: "Dev mode",
      groupId: ShellNavigationGroupId.LabsFooter,
      iconToken: ShellNavigationIconToken.DevMode,
    },
    {
      id: ShellNavigationItemId.LostWork,
      kind: ShellNavigationItemKind.Route,
      label: "Lost work",
      groupId: ShellNavigationGroupId.Labs,
      iconToken: ShellNavigationIconToken.LostWork,
      routeId: ShellNavigationRouteId.LostWork,
      gates: {
        [ShellNavigationSurface.Web]: [
          webFeatureFlagGate(LOST_WORK_NAV_FEATURE_FLAG_KEY),
        ],
      },
    },
    {
      id: ShellNavigationItemId.TokenOpsWaste,
      kind: ShellNavigationItemKind.Route,
      label: "TokenOps waste",
      groupId: ShellNavigationGroupId.Labs,
      iconToken: ShellNavigationIconToken.TokenOpsWaste,
      routeId: ShellNavigationRouteId.TokenOpsWaste,
      gates: {
        [ShellNavigationSurface.Web]: [
          webFeatureFlagGate(TOKENOPS_WASTE_NAV_FEATURE_FLAG_KEY),
        ],
      },
    },
    {
      id: ShellNavigationItemId.TokenCapitalization,
      kind: ShellNavigationItemKind.Route,
      label: "Token capitalization",
      groupId: ShellNavigationGroupId.Labs,
      iconToken: ShellNavigationIconToken.TokenCapitalization,
      routeId: ShellNavigationRouteId.TokenCapitalization,
      gates: {
        [ShellNavigationSurface.Web]: [
          webFeatureFlagGate(TOKEN_CAPITALIZATION_FEATURE_FLAG_KEY),
        ],
      },
    },
    {
      id: ShellNavigationItemId.Diagnostics,
      kind: ShellNavigationItemKind.Route,
      label: "Diagnostics",
      groupId: ShellNavigationGroupId.Account,
      iconToken: ShellNavigationIconToken.Diagnostics,
      routeId: ShellNavigationRouteId.Diagnostics,
    },
    {
      id: ShellNavigationItemId.Settings,
      kind: ShellNavigationItemKind.Route,
      label: "Settings",
      groupId: ShellNavigationGroupId.Account,
      iconToken: ShellNavigationIconToken.Settings,
      routeId: ShellNavigationRouteId.Settings,
    },
    {
      id: ShellNavigationItemId.Help,
      kind: ShellNavigationItemKind.Route,
      label: "Help",
      groupId: ShellNavigationGroupId.Labs,
      iconToken: ShellNavigationIconToken.Help,
      routeId: ShellNavigationRouteId.Help,
      gates: {
        [ShellNavigationSurface.Desktop]: [
          desktopLabsContainerGate(),
          desktopLabsItemGate(SHELL_DESKTOP_DOCS_HELP_NAV_GATE_KEY),
        ],
        [ShellNavigationSurface.Web]: [
          webFeatureFlagGate(HELP_COMPLETE_SURFACE_FLAG_KEY),
        ],
      },
    },
  ] as const;

export const SHELL_NAVIGATION_ROUTE_IDS: readonly ShellNavigationRouteId[] =
  Object.values(ShellNavigationRouteId);

export const SHELL_EXTENSION_SLOTS: readonly ShellExtensionSlot[] =
  Object.values(ShellExtensionSlot);

export const SHELL_EXTENSION_TARGET_IDS: readonly ShellExtensionTargetId[] = [
  ...Object.values(ShellNavigationGroupId),
  ...Object.values(ShellNavigationItemId),
  ...Object.values(ShellTourTargetId),
] as const;

export function isShellExtensionSlot(
  value: string
): value is ShellExtensionSlot {
  return KNOWN_EXTENSION_SLOTS.has(value);
}

export function isShellExtensionTargetId(
  value: string
): value is ShellExtensionTargetId {
  return KNOWN_EXTENSION_TARGET_IDS.has(value);
}

export function resolveShellExtensionProviders(
  providers: readonly ShellExtensionProvider[] | null | undefined
): ResolvedShellExtensionProvider[] {
  if (!providers) {
    return [];
  }
  return providers
    .map(resolveShellExtensionProvider)
    .filter(
      (provider): provider is ResolvedShellExtensionProvider =>
        provider !== null
    )
    .sort(compareResolvedExtensionProviders);
}

const KNOWN_EXTENSION_SLOTS = new Set<string>(SHELL_EXTENSION_SLOTS);
const KNOWN_EXTENSION_TARGET_IDS = new Set<string>(SHELL_EXTENSION_TARGET_IDS);

const EXTENSION_SLOT_ORDER = createExtensionSlotOrder();

function resolveShellExtensionProvider(
  provider: ShellExtensionProvider
): ResolvedShellExtensionProvider | null {
  if (provider.enabled === false || !isShellExtensionSlot(provider.slot)) {
    return null;
  }
  if (provider.targetId === undefined) {
    return {
      enabled: provider.enabled,
      id: provider.id,
      order: provider.order,
      slot: provider.slot,
    };
  }
  if (!isShellExtensionTargetId(provider.targetId)) {
    return null;
  }
  return {
    enabled: provider.enabled,
    id: provider.id,
    order: provider.order,
    slot: provider.slot,
    targetId: provider.targetId,
  };
}

function compareResolvedExtensionProviders(
  left: ResolvedShellExtensionProvider,
  right: ResolvedShellExtensionProvider
): number {
  const slotDelta =
    EXTENSION_SLOT_ORDER[left.slot] - EXTENSION_SLOT_ORDER[right.slot];
  if (slotDelta !== 0) {
    return slotDelta;
  }
  const orderDelta =
    extensionProviderOrder(left) - extensionProviderOrder(right);
  if (orderDelta !== 0) {
    return orderDelta;
  }
  return left.id.localeCompare(right.id);
}

function extensionProviderOrder(
  provider: ResolvedShellExtensionProvider
): number {
  const order = provider.order;
  return order === undefined || !Number.isFinite(order) ? 0 : order;
}

function webFeatureFlagGate(key: string): ShellNavigationGateDescriptor {
  return { kind: ShellNavigationGateKind.WebFeatureFlag, key };
}

function desktopLabsContainerGate(): ShellNavigationGateDescriptor {
  return {
    kind: ShellNavigationGateKind.DesktopLabsContainer,
    key: SHELL_DESKTOP_LABS_NAV_GATE_KEY,
  };
}

function desktopLabsItemGate(key: string): ShellNavigationGateDescriptor {
  return { kind: ShellNavigationGateKind.DesktopLabsItem, key };
}

function ownKeyNavGates(key: string): ShellNavigationSurfaceGateMap {
  return {
    [ShellNavigationSurface.Web]: [webFeatureFlagGate(key)],
    [ShellNavigationSurface.Desktop]: [desktopLabsItemGate(key)],
  };
}

function createExtensionSlotOrder(): Record<ShellExtensionSlot, number> {
  const order = Object.create(null) as Record<ShellExtensionSlot, number>;
  SHELL_EXTENSION_SLOTS.forEach((slot, index) => {
    order[slot] = index;
  });
  return order;
}

export const SHELL_CANONICAL_LANDING_ROUTE_ID =
  ShellNavigationRouteId.Dashboard;

export function shellNavigationGateKeys(
  surface: ShellNavigationSurface
): readonly string[] {
  const keys = new Set<string>();
  const descriptors = [...SHELL_NAVIGATION_GROUPS, ...SHELL_NAVIGATION_ITEMS];
  for (const descriptor of descriptors) {
    for (const gate of descriptor.gates?.[surface] ?? []) {
      if (gate.key !== undefined) {
        keys.add(gate.key);
      }
    }
  }
  return Array.from(keys);
}
