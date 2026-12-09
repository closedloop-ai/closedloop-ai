import {
  BarChart3Icon,
  BookOpenIcon,
  BotIcon,
  FileTextIcon,
  GitBranchIcon,
  HistoryIcon,
  InboxIcon,
  LayoutDashboardIcon,
  type LucideIcon,
  SettingsIcon,
  SquareCheckIcon,
  StethoscopeIcon,
} from "lucide-react";
import { NavId } from "./route-table";

export const NavSection = {
  Main: "main",
  Artifacts: "artifacts",
  Labs: "labs",
  Account: "account",
} as const;
export type NavSection = (typeof NavSection)[keyof typeof NavSection];

export type NavEntry = {
  id: NavId;
  label: string;
  icon: LucideIcon;
  section: NavSection;
};

export const NAV_ENTRIES: NavEntry[] = [
  {
    id: NavId.Documents,
    label: "Documents",
    icon: FileTextIcon,
    section: NavSection.Artifacts,
  },
  {
    id: NavId.Issues,
    label: "Issues",
    icon: SquareCheckIcon,
    section: NavSection.Artifacts,
  },
  {
    id: NavId.Dashboard,
    label: "Dashboard",
    icon: LayoutDashboardIcon,
    section: NavSection.Main,
  },
  {
    id: NavId.Inbox,
    label: "Inbox",
    icon: InboxIcon,
    section: NavSection.Main,
  },
  {
    id: NavId.Sessions,
    label: "Sessions",
    icon: HistoryIcon,
    section: NavSection.Artifacts,
  },
  {
    id: NavId.Branches,
    label: "Branches",
    icon: GitBranchIcon,
    section: NavSection.Artifacts,
  },
  {
    id: NavId.Agents,
    label: "Agents",
    icon: BotIcon,
    section: NavSection.Artifacts,
  },
  {
    id: NavId.Insights,
    label: "Insights",
    icon: BarChart3Icon,
    section: NavSection.Labs,
  },
  {
    id: NavId.Settings,
    label: "Settings",
    icon: SettingsIcon,
    section: NavSection.Account,
  },
  {
    id: NavId.Diagnostics,
    label: "Diagnostics",
    icon: StethoscopeIcon,
    section: NavSection.Account,
  },
  {
    id: NavId.Help,
    label: "Help",
    icon: BookOpenIcon,
    section: NavSection.Labs,
  },
];

export const NAV_SECTION_LABELS: Record<NavSection, string | null> = {
  [NavSection.Main]: null,
  [NavSection.Artifacts]: "Artifacts",
  [NavSection.Labs]: "Labs",
  [NavSection.Account]: null,
};

export function navEntryFor(id: NavId): NavEntry | undefined {
  return NAV_ENTRIES.find((entry) => entry.id === id);
}

export function pageTitleForNav(id: NavId): string {
  return navEntryFor(id)?.label ?? id;
}

export const FOCUS_MODE = true;

const FOCUSED_NAV_IDS: readonly NavId[] = [
  NavId.Dashboard,
  NavId.Inbox,
  NavId.Sessions,
  NavId.Branches,
];

const FOCUS_MODE_EXEMPT_SECTIONS: readonly NavSection[] = [
  NavSection.Artifacts,
  NavSection.Account,
];

function displaySection(entry: NavEntry): NavSection {
  if (FOCUS_MODE_EXEMPT_SECTIONS.includes(entry.section)) {
    return entry.section;
  }
  if (!FOCUS_MODE) {
    return entry.section;
  }
  return FOCUSED_NAV_IDS.includes(entry.id) ? NavSection.Main : NavSection.Labs;
}

export function navItemsForSection(section: NavSection): NavEntry[] {
  return NAV_ENTRIES.filter((entry) => displaySection(entry) === section);
}

export function navSectionFor(id: NavId): NavSection | undefined {
  const entry = navEntryFor(id);
  return entry ? displaySection(entry) : undefined;
}
