import { CLAUDE_CODE_OTEL_CAPTURE_FEATURE_FLAG_KEY } from "./claude-code-otel-capture-flag.js";

export const DESKTOP_COLLECT_CLAUDE_ENABLED_FEATURE_FLAG_KEY =
  "collectClaudeEnabled";
export const DESKTOP_COLLECT_CURSOR_ENABLED_FEATURE_FLAG_KEY =
  "collectCursorEnabled";
export const DESKTOP_COLLECT_COPILOT_ENABLED_FEATURE_FLAG_KEY =
  "collectCopilotEnabled";
export const DESKTOP_COLLECT_GROK_ENABLED_FEATURE_FLAG_KEY =
  "collectGrokEnabled";

export const COLLECTION_FEATURE_FLAGS = [
  {
    key: CLAUDE_CODE_OTEL_CAPTURE_FEATURE_FLAG_KEY,
    default: false,
    label: "Capture Claude Code OpenTelemetry",
    description:
      "Store the cost, API-request, and tool-permission measurements Claude Code already sends to the local collector, instead of discarding them. Identifiers and numbers only — never prompts, responses, or tool inputs.",
    category: "Labs" as const,
    hiddenFromLabs: true,
  },
  {
    key: DESKTOP_COLLECT_CLAUDE_ENABLED_FEATURE_FLAG_KEY,
    default: true,
    label: "Collect Claude Code sessions",
    description:
      "Reads your local Claude Code transcripts (~/.claude) to populate the Agent Dashboard. Turn off to stop Claude data collection entirely.",
    category: "Data Collection" as const,
    requiresRestart: true,
    hiddenFromLabs: true,
  },
  {
    key: DESKTOP_COLLECT_CURSOR_ENABLED_FEATURE_FLAG_KEY,
    default: true,
    label: "Collect Cursor sessions",
    description:
      "Reads your local Cursor transcripts (~/.cursor) to populate the Agent Dashboard. Turn off to stop Cursor data collection entirely.",
    category: "Data Collection" as const,
    requiresRestart: true,
    hiddenFromLabs: true,
  },
  {
    key: DESKTOP_COLLECT_COPILOT_ENABLED_FEATURE_FLAG_KEY,
    default: true,
    label: "Collect GitHub Copilot sessions",
    description:
      "Reads your local GitHub Copilot chat/CLI history (VS Code workspace storage, ~/.copilot) to populate the Agent Dashboard. Turn off to stop Copilot data collection entirely.",
    category: "Data Collection" as const,
    requiresRestart: true,
    hiddenFromLabs: true,
  },
  {
    key: DESKTOP_COLLECT_GROK_ENABLED_FEATURE_FLAG_KEY,
    default: true,
    label: "Collect Grok sessions",
    description:
      "Reads your local Grok transcripts (~/.grok) to populate the Agent Dashboard. Turn off to stop Grok data collection entirely.",
    category: "Data Collection" as const,
    requiresRestart: true,
    hiddenFromLabs: true,
  },
  {
    key: "planExtractionEnabled" as const,
    default: false,
    label: "Plan Extraction",
    description:
      "Host-owned opt-in for Plans / plan extraction UI in the embedded Agent Dashboard.",
    category: "Experimental" as const,
  },
] as const;
