import { AGENTS_DEFINITION_EMPTY_STATE_FLAG_KEY } from "@repo/api/src/types/agents-definition-empty-state-flag";
import { AGENTS_NAV_FLAG_KEY } from "@repo/api/src/types/agents-nav-flag";
import { AGENTS_SOURCE_PROVENANCE_FLAG_KEY } from "@repo/api/src/types/agents-source-provenance-flag";
import { AGENTS_TYPE_TAB_OVERFLOW_FLAG_KEY } from "@repo/api/src/types/agents-type-tab-overflow-flag";
import { SHOW_REDACTED_SYNC_LEVEL_FLAG_KEY } from "@repo/api/src/types/show-redacted-sync-level-flag";

export const DESKTOP_SHOW_REDACTED_SYNC_LEVEL_FEATURE_FLAG_KEY =
  SHOW_REDACTED_SYNC_LEVEL_FLAG_KEY;
export const DESKTOP_LOCAL_SESSION_AUTHORED_PR_GATE_FEATURE_FLAG_KEY =
  "localSessionAuthoredPrGate";
export const DESKTOP_THREAD_VIEWERSHIP_SIGNAL_FEATURE_FLAG_KEY =
  "threadViewershipSignal";
export const DESKTOP_LABS_NAV_FEATURE_FLAG_KEY = "labsNav";
export const DESKTOP_AGENTS_SOURCE_PROVENANCE_FEATURE_FLAG_KEY =
  AGENTS_SOURCE_PROVENANCE_FLAG_KEY;

export const DESKTOP_AGENTS_DEFINITION_EMPTY_STATE_FEATURE_FLAG_KEY =
  AGENTS_DEFINITION_EMPTY_STATE_FLAG_KEY;

export const DESKTOP_AGENTS_TYPE_TAB_OVERFLOW_FEATURE_FLAG_KEY =
  AGENTS_TYPE_TAB_OVERFLOW_FLAG_KEY;

export const DESKTOP_SUBSCRIPTION_SESSION_LIMITS_FEATURE_FLAG_KEY =
  "subscriptionSessionLimits";

export const DESKTOP_OPENCODE_WITHHELD_DIAGNOSTICS_FEATURE_FLAG_KEY =
  "opencode-withheld-diagnostics";

export const DESKTOP_ACTIVITY_COVERAGE_DIAGNOSTICS_FEATURE_FLAG_KEY =
  "activity-coverage-diagnostics";

export const LABS_DETAIL_FEATURE_FLAGS = [
  {
    key: DESKTOP_LOCAL_SESSION_AUTHORED_PR_GATE_FEATURE_FLAG_KEY,
    default: false,
    label: "Authored-only pull requests on Local sessions",
    description:
      "Shows a pull request on a Local session only when that session actually opened it — the same rule the web view applies. Sessions that merely mentioned or reviewed a PR stop showing a pull-request pill, and stop being rescued from Abandoned to Completed because of one.",
    category: "Labs" as const,
  },
  {
    key: DESKTOP_THREAD_VIEWERSHIP_SIGNAL_FEATURE_FLAG_KEY,
    default: false,
    label: "Opened subagent threads count as attended",
    description:
      "Treats a thread another agent spawned as attended once you have opened it, instead of scoring it as fully autonomous because of how it was launched. Only threads you open while this is on are recorded; a subagent thread you never opened is unchanged, and so is every thread you started yourself.",
    category: "Labs" as const,
  },
  {
    key: DESKTOP_LABS_NAV_FEATURE_FLAG_KEY,
    default: false,
    label: "Enable Labs",
    description:
      "Shows the Labs section in the sidebar and makes its pages reachable. Off by default; toggled from the Enable Labs item in the application menu.",
    category: "Labs" as const,
    hiddenFromLabs: true,
  },
  {
    key: DESKTOP_AGENTS_SOURCE_PROVENANCE_FEATURE_FLAG_KEY,
    default: false,
    label: "Honest Agents source column",
    description:
      "The Source column shows a dash when no real source was recorded instead of repeating the component's own name.",
    category: "Labs" as const,
  },
  {
    key: DESKTOP_SHOW_REDACTED_SYNC_LEVEL_FEATURE_FLAG_KEY,
    default: false,
    label: "Show the Redacted sessions level",
    description:
      "Shows the Redacted sessions option in Data & Sync. It behaves like Metadata only until redaction ships.",
    category: "Labs" as const,
  },
  {
    key: DESKTOP_AGENTS_DEFINITION_EMPTY_STATE_FEATURE_FLAG_KEY,
    default: false,
    label: "Honest Agents definition empty state",
    description:
      "A component with no definition body says whether none was ever recorded, or one exists that could not be read, instead of one line for both.",
    category: "Labs" as const,
  },
  {
    key: DESKTOP_AGENTS_TYPE_TAB_OVERFLOW_FEATURE_FLAG_KEY,
    default: false,
    label: "Agents type-tab overflow menu",
    description:
      "In a narrow window the Agents catalog type tabs that do not fit collapse into a menu that names them, instead of scrolling off behind an edge fade with no way to reach them.",
    category: "Labs" as const,
    dependsOn: AGENTS_NAV_FLAG_KEY,
  },
  {
    key: DESKTOP_ACTIVITY_COVERAGE_DIAGNOSTICS_FEATURE_FLAG_KEY,
    default: false,
    label: "Activity coverage diagnostics",
    description:
      "Adds a Coverage tab to Diagnostics showing how much of your imported spend the activity classifier confidently attributed to a real activity, broken down by harness, autonomy, ClosedLoop-user and session length. Cohorts with too few sessions to read are marked as such rather than shown as a comparable number.",
    category: "Labs" as const,
  },
  {
    key: DESKTOP_OPENCODE_WITHHELD_DIAGNOSTICS_FEATURE_FLAG_KEY,
    default: false,
    label: "Withheld data diagnostics",
    description:
      "Adds a Withheld tab to Diagnostics listing OpenCode subagent sessions that could not be imported because their parent session failed to parse: how many were withheld, how many tokens they carry, and when they ran. Without it those sessions are simply missing, and the shortfall is indistinguishable from a session that genuinely had no subagents.",
    category: "Labs" as const,
  },
  {
    key: DESKTOP_SUBSCRIPTION_SESSION_LIMITS_FEATURE_FLAG_KEY,
    default: false,
    label: "Subscription session limits",
    description:
      "Shows how much of your Claude subscription's 5-hour and weekly limits you have used. Reads your existing Claude Code sign-in to fetch the usage figures Anthropic reports; off by default, and while off nothing is read or requested.",
    category: "Labs" as const,
  },
] as const;
