import path from "node:path";

const TRANSCRIPT_STATE_DIR_NAME = "agent-dashboard-ingest";

export function resolveDesktopTranscriptStateDir(userDataPath: string): string {
  return path.join(userDataPath, TRANSCRIPT_STATE_DIR_NAME);
}
