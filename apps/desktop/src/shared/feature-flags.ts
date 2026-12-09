import { AGENTS_CARD_ATTRIBUTE_LABELS_FLAG_KEY } from "@repo/api/src/types/agents-card-attribute-labels-flag";
import { AGENTS_NAV_FLAG_KEY } from "@repo/api/src/types/agents-nav-flag";
import { BRANCH_TIMELINE_COST_FALLBACK_MARKER_FLAG_KEY } from "@repo/api/src/types/branch-timeline-cost-fallback-marker-flag";
import { BRANCHES_COHORT_TRANSPARENCY_FLAG_KEY } from "@repo/api/src/types/branches-cohort-transparency-flag";
import { SESSION_METRIC_POPULATION_DISCLOSURE_FLAG_KEY } from "@repo/api/src/types/session-metric-population-disclosure-flag";
import { SESSION_TRACE_EVIDENCE_DISCLOSURE_FLAG_KEY } from "@repo/api/src/types/session-trace-evidence-disclosure-flag";
import { DESKTOP_DOCS_HELP_FEATURE_FLAG_KEY } from "./desktop-docs-help-flag.js";
import { COLLECTION_FEATURE_FLAGS } from "./feature-flags-collection.js";
import { LABS_DETAIL_FEATURE_FLAGS } from "./feature-flags-labs-detail.js";
import { LABS_SURFACE_FEATURE_FLAGS } from "./feature-flags-labs-surfaces.js";
import { SHARED_UI_FEATURE_FLAGS } from "./feature-flags-shared-ui.js";

export type FlagDefinition = {
  key: string;
  default: boolean;
  label: string;
  description: string;
  category:
    | "CLI Tools"
    | "Cloud"
    | "Data Collection"
    | "Diagnostics"
    | "Experimental"
    | "Labs"
    | "Security";
  requiresRestart?: boolean;
  dependsOn?: string;
  envOverride?: string;
  hiddenFromLabs?: boolean;
};

export const DESKTOP_AGENT_COACHING_TIPS_FEATURE_FLAG_KEY = "agentCoachingTips";
export const DESKTOP_AGENT_COACHING_PACKS_FEATURE_FLAG_KEY =
  "agentCoachingPacks";
export const DESKTOP_TRANSCRIPT_SYNC_FEATURE_FLAG_KEY = "transcriptSyncEnabled";
export const DESKTOP_SESSIONS_DURATION_CALENDAR_QUALIFIER_FEATURE_FLAG_KEY =
  "sessions-duration-calendar-qualifier";

export const DESKTOP_BRANCH_TIMELINE_COST_FALLBACK_MARKER_FEATURE_FLAG_KEY =
  BRANCH_TIMELINE_COST_FALLBACK_MARKER_FLAG_KEY;
export const DESKTOP_BRANCHES_COHORT_TRANSPARENCY_FEATURE_FLAG_KEY =
  BRANCHES_COHORT_TRANSPARENCY_FLAG_KEY;
export const DESKTOP_SESSION_METRIC_POPULATION_DISCLOSURE_FEATURE_FLAG_KEY =
  SESSION_METRIC_POPULATION_DISCLOSURE_FLAG_KEY;
export const DESKTOP_SESSION_TRACE_EVIDENCE_DISCLOSURE_FEATURE_FLAG_KEY =
  SESSION_TRACE_EVIDENCE_DISCLOSURE_FLAG_KEY;
export const DESKTOP_AGENTS_CARD_ATTRIBUTE_LABELS_FEATURE_FLAG_KEY =
  AGENTS_CARD_ATTRIBUTE_LABELS_FLAG_KEY;
export const DESKTOP_SESSION_DETAIL_READ_SOURCE_FEATURE_FLAG_KEY =
  "session-detail-read-source";
export const DESKTOP_AGENTS_NAV_FEATURE_FLAG_KEY = AGENTS_NAV_FLAG_KEY;
const FEATURE_FLAGS_INTERNAL = [
  ...COLLECTION_FEATURE_FLAGS,
  {
    key: DESKTOP_SESSION_DETAIL_READ_SOURCE_FEATURE_FLAG_KEY,
    default: false,
    label: "Session Detail Read Source",
    description:
      "Shows which store a session's details were read from, on the session detail pane.",
    category: "Labs" as const,
  },
  {
    key: DESKTOP_AGENT_COACHING_TIPS_FEATURE_FLAG_KEY,
    default: false,
    label: "Agent Coaching Tips",
    description:
      "Shows personalized coaching tips in Sessions based on local agent history and prior tip feedback.",
    category: "Experimental" as const,
  },
  {
    key: DESKTOP_AGENT_COACHING_PACKS_FEATURE_FLAG_KEY,
    default: false,
    label: "Coaching Packs",
    description:
      "Lets an installed coaching pack override the built-in best-practice signals that power coaching tips. Requires Agent Coaching Tips.",
    category: "Experimental" as const,
  },
  {
    key: "cloudConnectionEnabled" as const,
    default: true,
    label: "Cloud Connection",
    description:
      "Enables the Socket.IO relay connection to the Closedloop cloud control plane.",
    category: "Cloud" as const,
    hiddenFromLabs: true,
  },
  {
    key: "sessionCompletionNotifications" as const,
    default: false,
    label: "Session Completion Notifications",
    description:
      "Shows a desktop notification when an agent session finishes (completed or errored), with a click-through to the session detail.",
    category: "Experimental" as const,
  },
  {
    key: "verboseLogging" as const,
    default: false,
    label: "Verbose Logging",
    description: "Enable verbose gateway logging for debugging.",
    category: "Diagnostics" as const,
  },
  {
    key: DESKTOP_TRANSCRIPT_SYNC_FEATURE_FLAG_KEY,
    default: false,
    label: "Transcript Sync",
    description:
      "Archives full Claude Code / Codex session transcripts (main + subagent) to Closedloop cloud storage while you are signed in. Streams file deltas in the background; never blocks the structured-metadata sync lane.",
    category: "Cloud" as const,
    requiresRestart: true,
    hiddenFromLabs: true,
  },
  {
    key: DESKTOP_DOCS_HELP_FEATURE_FLAG_KEY,
    default: false,
    label: "In-App Docs & Help",
    description:
      "Search and read the product docs inside the app — the Help view, command-palette docs answers, and contextual 'Help on this' links. Works offline from a bundled snapshot of the docs; use 'view latest online' for the freshest version.",
    category: "Labs" as const,
  },
  {
    key: DESKTOP_AGENTS_NAV_FEATURE_FLAG_KEY,
    default: false,
    label: "Agents workspace",
    description:
      "Shows the Agents workspace, where you can browse the agents, sub-agents, skills, and tools your sessions used.",
    category: "Labs" as const,
  },
  ...LABS_SURFACE_FEATURE_FLAGS,
  ...LABS_DETAIL_FEATURE_FLAGS,
  ...SHARED_UI_FEATURE_FLAGS,
] as const;

export type FlagKey = (typeof FEATURE_FLAGS_INTERNAL)[number]["key"];

export const FEATURE_FLAGS: readonly FlagDefinition[] = FEATURE_FLAGS_INTERNAL;

const FLAG_DEFINITIONS_BY_KEY: ReadonlyMap<string, FlagDefinition> = new Map(
  FEATURE_FLAGS.map((definition) => [definition.key, definition])
);

export function getFlagDefinition(key: FlagKey): FlagDefinition {
  const def = FLAG_DEFINITIONS_BY_KEY.get(key);
  if (!def) {
    throw new Error(`Unknown feature flag: ${key}`);
  }
  return def;
}

export const FLAG_KEYS: ReadonlySet<string> = new Set(
  FEATURE_FLAGS.map((f) => f.key)
);
