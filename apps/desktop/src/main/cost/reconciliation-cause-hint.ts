const GENAI_PRICES_PROJECT_URL = "https://github.com/pydantic/genai-prices";

export type DriftCauseId =
  | "cache_write_1h_unmodeled"
  | "server_side_tool_use"
  | "batch_api_discount"
  | "trial_credit"
  | "unknown";

export type DriftCauseFeatures = {
  vendor: string;
  driftMicroCents: number;
  localMicroCents: number;
  vendorMicroCents: number;
  hasCacheWriteTokens: boolean;
  hasServerSideToolUse?: boolean;
};

export type DriftCauseHint = {
  cause: DriftCauseId;
  title: string;
  detail: string;
  link?: string;
  permanent: boolean;
};

const CACHE_WRITE_1H_HINT: DriftCauseHint = {
  cause: "cache_write_1h_unmodeled",
  title: "1-hour cache write not modeled",
  detail:
    "genai-prices does not price Anthropic's 1-hour cache-write tier, so days that wrote 1h cache entries are billed slightly higher than the local estimate.",
  link: GENAI_PRICES_PROJECT_URL,
  permanent: true,
};

const SERVER_SIDE_TOOL_HINT: DriftCauseHint = {
  cause: "server_side_tool_use",
  title: "Server-side tool use billed separately",
  detail:
    "Server-side tools (e.g. web search or code execution) are charged on top of token usage and are not captured by the local token-based estimate.",
  permanent: false,
};

const BATCH_DISCOUNT_HINT: DriftCauseHint = {
  cause: "batch_api_discount",
  title: "Batch API discount applied",
  detail:
    "The vendor billed less than the local estimate, consistent with a batch/async discount that the local per-request pricing does not apply.",
  permanent: false,
};

const TRIAL_CREDIT_HINT: DriftCauseHint = {
  cause: "trial_credit",
  title: "Covered by credit or trial",
  detail:
    "The vendor billed nothing for usage the local estimate priced, consistent with promotional credit, a free trial, or a not-yet-posted invoice.",
  permanent: false,
};

const UNKNOWN_HINT: DriftCauseHint = {
  cause: "unknown",
  title: "Cause not determined",
  detail:
    "The drift does not match a known pattern. Use Export for support to share this day×model for investigation.",
  permanent: false,
};

export function rankDriftCauses(
  features: DriftCauseFeatures
): DriftCauseHint[] {
  const hints: DriftCauseHint[] = [];
  const drift = features.driftMicroCents;

  if (drift < 0) {
    if (features.vendor === "anthropic" && features.hasCacheWriteTokens) {
      hints.push(CACHE_WRITE_1H_HINT);
    }
    if (features.hasServerSideToolUse === true) {
      hints.push(SERVER_SIDE_TOOL_HINT);
    }
    hints.push(UNKNOWN_HINT);
    return hints;
  }

  if (drift > 0) {
    if (features.vendorMicroCents === 0 && features.localMicroCents > 0) {
      hints.push(TRIAL_CREDIT_HINT);
    } else {
      hints.push(BATCH_DISCOUNT_HINT);
    }
    hints.push(UNKNOWN_HINT);
    return hints;
  }

  return hints;
}
