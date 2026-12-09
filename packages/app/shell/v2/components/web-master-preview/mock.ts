import { countNeedsAttention } from "../../../../inbox/components/web-master-preview/inbox-v2-model";
import { seedThreads } from "../../../../inbox/components/web-master-preview/inbox-v2-threads";

export const WEB_MASTER_BASE_PATH = "/p/web-master";

export type NavItem = {
  label: string;
  icon: NavIconName;
  count?: number;

  isPrototypeOnly?: boolean;

  href?: string;
};

export type NavIconName =
  | "dashboard"
  | "inbox"
  | "my-issues"
  | "documents"
  | "issues"
  | "sessions"
  | "branches"
  | "agents"
  | "insights"
  | "approvals"
  | "requests"
  | "generic-artifact"
  | "prototypes";

export type TeamFavorite = { id: string; name: string; href: string };

export type TeamItem = {
  id: string;
  name: string;
  href?: string;
  isActive?: boolean;
  favorites?: readonly TeamFavorite[];
};

export const primaryNav: readonly NavItem[] = [
  {
    label: "Dashboard",
    icon: "dashboard",
    href: `${WEB_MASTER_BASE_PATH}/dashboard`,
  },
];

export const artifactsNav: readonly NavItem[] = [
  {
    label: "Sessions",
    icon: "sessions",
    href: `${WEB_MASTER_BASE_PATH}/sessions`,
  },
  {
    label: "Branches",
    icon: "branches",
    href: `${WEB_MASTER_BASE_PATH}/branches`,
  },
];

export const teams: readonly TeamItem[] = [
  { id: "team-demo", name: "ClosedLoop Demo" },
  {
    id: "team-closedloop",
    name: "ClosedLoop",
    href: `${WEB_MASTER_BASE_PATH}/projects`,
    favorites: [
      {
        id: "fav-sprint-0810",
        name: "8/10-14",
        href: `${WEB_MASTER_BASE_PATH}/projects/sprint-0810`,
      },
      {
        id: "fav-sprint-0817",
        name: "8/17-21",
        href: `${WEB_MASTER_BASE_PATH}/projects/sprint-0817`,
      },
      {
        id: "fav-ottilie-august",
        name: "Ottilie August Strategic Projects",
        href: `${WEB_MASTER_BASE_PATH}/projects/ottilie-august`,
      },
    ],
  },
  { id: "team-platform", name: "Platform Engineering" },
  { id: "team-pe-test", name: "PE TEST" },
];

export const labsNav: readonly NavItem[] = [
  {
    label: "Inbox",
    icon: "inbox",

    count: countNeedsAttention(seedThreads, []),
    href: `${WEB_MASTER_BASE_PATH}/inbox`,
  },
  { label: "My Issues", icon: "my-issues" },
  { label: "Insights", icon: "insights" },
  { label: "Approvals", icon: "approvals" },
  { label: "Requests", icon: "requests" },
];
