import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import {
  dataSyncLevelAllowsTranscripts,
  toDataSyncLevel,
} from "@repo/api/src/types/data-sync-level";

export function resolveTranscriptNeverExpected(
  session: Pick<AgentSessionDetail, "dataSyncLevel">,
  shellValue: boolean | undefined
): boolean | undefined {
  const servedLevel = toDataSyncLevel(session.dataSyncLevel);
  if (servedLevel === undefined) {
    return shellValue;
  }
  return !dataSyncLevelAllowsTranscripts(servedLevel);
}
