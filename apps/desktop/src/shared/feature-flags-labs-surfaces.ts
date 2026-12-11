import { AGENTS_BOUNDED_PAGE_DATA_FLAG_KEY } from "@repo/api/src/types/agents-bounded-page-data-flag";
import { SESSIONS_BRANCHES_TAB_TITLES_FLAG_KEY } from "@repo/api/src/types/sessions-branches-tab-titles-flag";
import { TAG_CREATE_COLOR_FLAG_KEY } from "@repo/api/src/types/tag-create-color-flag";
import { DESKTOP_STOPPED_LANE_READINESS_FEATURE_FLAG_KEY } from "./stopped-lane-readiness-flag.js";

export const DESKTOP_DB_AHEAD_BANNER_FEATURE_FLAG_KEY = "db-ahead-banner";
export const DESKTOP_BOOT_IMPORT_DEGRADED_TERMINAL_FEATURE_FLAG_KEY =
  "boot-import-degraded-terminal";
export const DESKTOP_AGENTS_BOUNDED_PAGE_DATA_FEATURE_FLAG_KEY =
  AGENTS_BOUNDED_PAGE_DATA_FLAG_KEY;
export const DESKTOP_TAG_CREATE_COLOR_FEATURE_FLAG_KEY =
  TAG_CREATE_COLOR_FLAG_KEY;
export const DESKTOP_SESSIONS_BRANCHES_TAB_TITLES_FEATURE_FLAG_KEY =
  SESSIONS_BRANCHES_TAB_TITLES_FLAG_KEY;
export const LABS_SURFACE_FEATURE_FLAGS = [
  {
    key: DESKTOP_STOPPED_LANE_READINESS_FEATURE_FLAG_KEY,
    default: false,
    label: "Honest cloud sync status",
    description:
      "Only say your history is up to date once every sync lane has actually run and delivered. A lane that is switched off or has not started yet reads as 'Checking…' instead of counting as synced, and a backlog is reported per kind — sessions, transcripts, comments — rather than as one combined number.",
    category: "Labs" as const,
  },
  {
    key: DESKTOP_DB_AHEAD_BANNER_FEATURE_FLAG_KEY,
    default: false,
    label: "DB-ahead update banner",
    description:
      "Shows a prominent 'update required' banner when the local database was created by a newer version of Closedloop than the one you're running, so session parsing and cloud sync can't start until you update. Observable-only.",
    category: "Labs" as const,
  },
  {
    key: DESKTOP_BOOT_IMPORT_DEGRADED_TERMINAL_FEATURE_FLAG_KEY,
    default: false,
    label: "Honest partial-import state",
    description:
      "When the first-launch import stops with files it could not read, the import splash says so instead of reporting it finished. Those files are still retried automatically, and on the next launch.",
    category: "Labs" as const,
  },
  {
    key: DESKTOP_TAG_CREATE_COLOR_FEATURE_FLAG_KEY,
    default: false,
    label: "Pick a tag colour on create",
    description:
      "After you create a tag from the tag picker, the picker stays open and offers the colour palette for it instead of closing on the colour the server picked. The tag is created and applied either way, and its colour is still editable from tag settings.",
    category: "Labs" as const,
  },
  {
    key: DESKTOP_SESSIONS_BRANCHES_TAB_TITLES_FEATURE_FLAG_KEY,
    default: false,
    label: "Sessions and Branches tab titles",
    description:
      "Names the window title after the Sessions or Branches page, or the session or branch, you have open, instead of the app name on every page.",
    category: "Labs" as const,
  },
  {
    key: DESKTOP_AGENTS_BOUNDED_PAGE_DATA_FEATURE_FLAG_KEY,
    default: false,
    label: "Agents list bounded page load",
    description:
      "Loads only the page of components you are looking at, plus the filter counts and summary totals, instead of loading every component in the workspace and working it out in the app. The list shows the same rows and the same numbers either way.",
    category: "Labs" as const,
  },
] as const;
