import fs from "node:fs";
import path from "node:path";

const SESSION_META = "session_meta";
const TURN_CONTEXT = "turn_context";
const USER_MESSAGE = "user_message";
const ASSISTANT_MESSAGE = "assistant_message";

export type CursorTranscriptSeed = {
  sessionId: string;
  cwd: string;
  startedAt: string;
};

export function seedCursorTranscript(
  cursorHome: string,
  seed: CursorTranscriptSeed,
  project = "e2e-cursor-project"
): string {
  const sessionDir = path.join(
    cursorHome,
    "projects",
    project,
    "agent-transcripts",
    seed.sessionId
  );
  fs.mkdirSync(sessionDir, { recursive: true });

  const started = Date.parse(seed.startedAt);
  const at = (offsetMs: number) => new Date(started + offsetMs).toISOString();
  const lines = [
    {
      type: SESSION_META,
      timestamp: at(0),
      payload: {
        cwd: seed.cwd,
        cursor_version: "0.42.0",
        git: { branch: "main" },
      },
    },
    {
      type: TURN_CONTEXT,
      timestamp: at(500),
      payload: { model: "claude-sonnet-4-6" },
    },
    {
      type: USER_MESSAGE,
      timestamp: at(1000),
      payload: { content: "seeded cursor turn" },
    },
    {
      type: ASSISTANT_MESSAGE,
      timestamp: at(2000),
      payload: { content: "seeded cursor reply" },
    },
  ];

  const transcriptPath = path.join(sessionDir, `${seed.sessionId}.jsonl`);
  fs.writeFileSync(
    transcriptPath,
    `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`,
    "utf8"
  );
  return transcriptPath;
}
