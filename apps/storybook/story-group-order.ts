export type StorybookGroupOrderEntry = {
  readonly name: string;
  readonly subgroups?: readonly string[];
};

const ELEMENT_KIND_ORDER: readonly StorybookGroupOrderEntry[] = [
  { name: "Actions" },
  { name: "Inputs" },
  { name: "Data Display", subgroups: ["Tables"] },
  { name: "Charts" },
  { name: "Content" },
  { name: "Layout" },
  { name: "Navigation" },
  { name: "Overlays" },
  { name: "Feedback & Status" },
];

const FEATURE_DOMAIN_ORDER: readonly StorybookGroupOrderEntry[] = [
  { name: "Agents", subgroups: ["Detail", "Workspace", "General"] },
  { name: "App Shell" },
  { name: "Branches" },
  { name: "Compute" },
  { name: "Custom Fields" },
  { name: "Desktop Shell" },
  { name: "Diagnostics" },
  { name: "Documents" },
  { name: "Help" },
  { name: "Inbox" },
  { name: "Insights" },
  { name: "My Tasks" },
  { name: "Onboarding" },
  { name: "Organizations" },
  { name: "Projects" },
  { name: "Search" },
  { name: "Session Limits" },
  { name: "Sessions" },
  { name: "Settings" },
  { name: "Tags" },
];

export const storybookStartHereGroupOrder: readonly StorybookGroupOrderEntry[] =
  [{ name: "Introduction" }, { name: "Catalog" }, { name: "Version History" }];

export const storybookLevelGroupOrder: Readonly<
  Record<string, readonly StorybookGroupOrderEntry[]>
> = {
  Foundations: [
    { name: "Colors" },
    { name: "Typography" },
    { name: "Spacing" },
    { name: "Radius & Elevation" },
    { name: "Motion" },
  ],
  Primitives: ELEMENT_KIND_ORDER,
  Composites: [...ELEMENT_KIND_ORDER, ...FEATURE_DOMAIN_ORDER],
  Surfaces: [
    { name: "Sessions" },
    { name: "Branches" },
    { name: "Agents" },
    { name: "Documents" },
    { name: "Projects" },
    { name: "PRDs" },
    { name: "Implementation Plans" },
  ],
};

export function storybookGroupRank(level: string, groupName: string) {
  const groups = storybookLevelGroupOrder[level] ?? [];
  const index = groups.findIndex((group) => group.name === groupName);
  return index === -1 ? Number.MAX_SAFE_INTEGER : index;
}

export function storybookSubgroupRank(
  level: string,
  groupName: string,
  subgroupName: string
) {
  if (!subgroupName) {
    return -1;
  }

  const groups = storybookLevelGroupOrder[level] ?? [];
  const subgroups =
    groups.find((group) => group.name === groupName)?.subgroups ?? [];
  const index = subgroups.indexOf(subgroupName);
  return index === -1 ? Number.MAX_SAFE_INTEGER : index;
}

export type StorySortOrderNode = string | readonly StorySortOrderNode[];

export const storybookPatternsV2Root = "Patterns";

export const StorybookLifecycle = {
  Experimental: "experimental",
  Preview: "preview",
  Stable: "stable",
  Deprecated: "deprecated",
} as const;
export type StorybookLifecycle =
  (typeof StorybookLifecycle)[keyof typeof StorybookLifecycle];

export const storybookLifecycleTags: readonly StorybookLifecycle[] =
  Object.values(StorybookLifecycle);

export const storybookVersionedLevels: readonly string[] = [
  "Foundations",
  "Primitives",
  "Composites",
];

export const storybookBaselineVersion = "v1.0";

export const storybookNextVersion = "v2.0";

export function storybookReleaseOfLifecycle(
  lifecycle: StorybookLifecycle
): string {
  return lifecycle === StorybookLifecycle.Deprecated
    ? storybookBaselineVersion
    : storybookNextVersion;
}

export const storybookDefaultStoryName = "Default";

export const storybookSharedStateOrder: readonly string[] = [
  "Loading",
  "Syncing",
  "Empty",
  "No Matches",
  "Error",
  "Not Found",
  "No Permission",
  "Unavailable",
  "Stale",
];

export const storybookStateSynonyms: Readonly<Record<string, string>> = {
  Permission: "No Permission",
  "No Sessions": "Empty",
  "Failed Retrieval": "Error",
  "Load Failed": "Error",
  "Failed Load": "Error",
};

export const storybookStateOrderRoots: readonly string[] = [
  "Composites",
  "Patterns",
  "Surfaces",
];

export function storybookVersionedRoot(level: string, version: string) {
  return version === storybookNextVersion ? level : `${level} ${version}`;
}

export function storybookBaselineRoot(level: string) {
  return storybookVersionedRoot(level, storybookBaselineVersion);
}

export const storybookSurfacesV2Root = "Surfaces";

export const storybookSurfacesV2Order: readonly StorySortOrderNode[] = [
  "Dashboard",
  "Inbox",
  ["Inbox", "Round 1 Design"],
  "Artifacts",
  [
    "Documents",
    ["Documents List", "Document Detail"],
    "Issues",
    ["Issues List", "Issue Detail"],
    "Sessions",
    ["Sessions List", "Session Detail"],
    "Branches",
    ["Branches List", "Branch Detail"],
  ],
  "Your Teams",
  ["Projects List", "Project Detail", "Archived Projects"],
  "Labs",
  [
    "Search",
    "Inbox",
    "My Tasks",
    "My Artifacts",
    "Agents",
    ["Agents List", "Agent Detail"],
  ],
  "Workspace Menu",
  [
    "Settings",
    [
      "Profile",
      "Connected Devices",
      "Plugins",
      "General",
      "Members",
      "Custom Fields",
      "Tags",
      "API Keys",
      "Desktop App",
      "Other Labs Settings",
      "Desktop Authorize",
      "Desktop Connect",
    ],
    "Diagnostics",
  ],
  "Other Pages",
  [
    "Insights",
    "Lost work",
    "TokenOps waste",
    "PRDs",
    ["PRDs List", "PRD Detail"],
    "Implementation Plans",
    ["Plans List", "Plan Detail"],
    "Users",
    ["User Profile"],
    "Help",
  ],
  "Not In The Live App",
  "Desktop Only",
  ["Plans"],
  "Sign In",
  ["Sign In", "Sign Up", "SSO Callback", "GitHub Connect", "GitHub Link"],
  "Onboarding",
  "System States",
  [
    "Page Not Found",
    "Route Error",
    "Page Unavailable",
    "Workspace Access Failed",
    "API Unreachable",
  ],
];

export const storybookV2SharedGroup = "Shared";

export const storybookV2SharedOrder: readonly StorySortOrderNode[] = [
  "Artifact List",
  "Navigation",
  "Artifact Detail",
  "Activity",
  "Data Sync",
  "Data Controls",
  "Prototype Tools",
];

export const storybookV2PageTreeOrder: readonly StorySortOrderNode[] = [
  storybookV2SharedGroup,
  storybookV2SharedOrder,
  ...storybookSurfacesV2Order,
];

export const storybookV2OverviewPage = "Overview";

export const storybookCompositesV2Order: readonly StorySortOrderNode[] = [
  storybookV2OverviewPage,
  ...storybookV2PageTreeOrder,
];

export const storybookPatternsV2Order: readonly StorySortOrderNode[] = [
  storybookV2OverviewPage,
  ...storybookV2PageTreeOrder,
];

export const storybookSurfacesV2RootOrder: readonly StorySortOrderNode[] = [
  storybookV2OverviewPage,
  ...storybookSurfacesV2Order,
];

export const storybookPageTreeLevels: readonly string[] = ["Composites"];

export function storySortOrderPaths(
  order: readonly StorySortOrderNode[]
): ReadonlySet<string> {
  const paths = new Set<string>();
  const collect = (nodes: readonly StorySortOrderNode[], prefix: string[]) => {
    let last: string[] | null = null;
    for (const node of nodes) {
      if (typeof node === "string") {
        last = [...prefix, node];
        paths.add(last.join("/"));
      } else if (last) {
        collect(node, last);
      }
    }
  };
  collect(order, []);
  return paths;
}

export function buildStorySortOrder(): readonly StorySortOrderNode[] {
  const nextVersion: StorySortOrderNode[] = [];
  const baseline: StorySortOrderNode[] = [];

  for (const level of Object.keys(storybookLevelGroupOrder)) {
    if (level === "Surfaces") {
      nextVersion.push(
        storybookPatternsV2Root,
        storybookPatternsV2Order,
        storybookSurfacesV2Root,
        storybookSurfacesV2RootOrder
      );
    }
    const groups = storybookLevelGroupOrder[level] ?? [];
    if (groups.length === 0) {
      baseline.push(storybookBaselineRoot(level));
      continue;
    }

    const children: StorySortOrderNode[] = [];
    for (const group of groups) {
      children.push(group.name);
      if (group.subgroups?.length) {
        children.push(group.subgroups);
      }
    }
    if (storybookVersionedLevels.includes(level)) {
      nextVersion.push(
        storybookVersionedRoot(level, storybookNextVersion),
        storybookPageTreeLevels.includes(level)
          ? storybookCompositesV2Order
          : children
      );
    }
    baseline.push(storybookBaselineRoot(level), children);
  }

  return [
    "Start Here",
    storybookStartHereGroupOrder.map((group) => group.name),
    ...nextVersion,
    ...baseline,
  ];
}

export function lifecycleFitsRoot(
  lifecycle: StorybookLifecycle,
  root: string
): boolean {
  return (
    !root.endsWith(` ${storybookBaselineVersion}`) ||
    lifecycle === StorybookLifecycle.Deprecated
  );
}
