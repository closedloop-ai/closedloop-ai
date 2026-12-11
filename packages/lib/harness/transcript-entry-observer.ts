import type {
  NormalizedMessage,
  NormalizedSubagent,
  NormalizedToolUse,
} from "./types";

export type TranscriptEntryObserver = (entries: {
  messages: readonly NormalizedMessage[];
  toolUses: readonly NormalizedToolUse[];
  subagents?: ReadonlyMap<string, NormalizedSubagent>;
}) => void;
