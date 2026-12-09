import type { BasicUser } from "@repo/api/src/types/user";
import type { ReadSessionDeadLetterState } from "../agent-sync/agent-session-dead-letter-sync-state.js";
import type { SyncedAgentSession } from "../agent-sync/agent-session-sync-contract.js";
import type { LoadTranscriptBlobStates } from "./local-transcript-cloud-sync.js";
import type { SessionListQueryObserver } from "./session-list-query-execution.js";
import type { SanitizedQuery } from "./shared-agent-sessions-query.js";

export type WorkingSetOptions = {
  computeTargetId?: string | null;
  matcher?: (session: SyncedAgentSession, query: SanitizedQuery) => boolean;
  countIdle?: boolean;
  narrowBeforeHydration?: boolean;
};

export type GetSharedAgentSessionsOptions = SessionListQueryObserver & {
  computeTargetId?: string | null;
  orgDirectory?: ReadonlyMap<string, BasicUser>;
  onPendingOutboxAvailability?: (available: boolean) => void;
  loadTranscriptBlobStates?: LoadTranscriptBlobStates;
  readSessionDeadLetterState?: ReadSessionDeadLetterState;
};
