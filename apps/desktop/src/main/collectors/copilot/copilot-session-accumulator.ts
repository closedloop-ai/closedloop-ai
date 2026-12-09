import type {
  NormalizedApiError,
  NormalizedMessage,
  NormalizedSession,
  NormalizedTokenRecord,
  NormalizedToolUse,
  NormalizedTurnDuration,
} from "../types.js";
import type { TokenFields } from "./copilot-token-fields.js";

export type BaseSessionAccumulator = {
  firstTimestamp: string | null;
  lastTimestamp: string | null;
  userMessageCount: number;
  assistantMessageCount: number;
  thinkingBlockCount: number;
  pendingTurnStartedAt: string | null;
  messageTimestamps: string[];
  toolUses: NormalizedToolUse[];
  turnDurations: NormalizedTurnDuration[];
  apiErrors: NormalizedApiError[];
  toolResultErrors: NormalizedSession["toolResultErrors"];
  tokenFields: TokenFields;
  normalizedMessages: NormalizedMessage[];
  tokenSeries: NormalizedTokenRecord[];
};
