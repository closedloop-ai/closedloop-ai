import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { E2E_POISON_TRANSCRIPT_MARKER } from "../../../src/main/collectors/engine/e2e-parse-quarantine-seam.js";

export type SeedSession = {
  sessionId: string;
  slug: string;
  userText?: string;
  assistantText?: string;
  timestamp?: string;
  cwd?: string;
  gitBranch?: string;
  pushBranch?: boolean;
};

export function seedClaudeTranscripts(
  claudeHome: string,
  sessions: SeedSession[],
  project = "e2e-project"
): void {
  const projectDir = path.join(claudeHome, "projects", project);
  fs.mkdirSync(projectDir, { recursive: true });
  const cwd = path.join(os.tmpdir(), project);

  for (const session of sessions) {
    const transcriptPath = path.join(projectDir, `${session.sessionId}.jsonl`);
    const timestamp = session.timestamp ?? recentTranscriptTimestamp();
    const lines: Record<string, unknown>[] = [
      {
        type: "user",
        timestamp,
        cwd: session.cwd ?? cwd,
        gitBranch: session.gitBranch ?? "main",
        version: "1.0.0",
        slug: session.slug,
        entrypoint: "claude",
        message: {
          role: "user",
          content: session.userText ?? `Seeded transcript for ${session.slug}.`,
        },
      },
      {
        type: "assistant",
        timestamp: bumpSeconds(timestamp, 5),
        message: {
          model: "claude-opus-4-5",
          usage: {
            input_tokens: 12,
            output_tokens: 5,
            cache_read_input_tokens: 0,
            cache_creation_input_tokens: 0,
          },
          content: [
            {
              type: "text",
              text: session.assistantText ?? "Seeded assistant reply.",
            },
          ],
        },
      },
    ];
    if (session.pushBranch) {
      const branch = session.gitBranch ?? "main";
      const toolUseId = `toolu_seed_push_${session.sessionId}`;
      lines.push(
        {
          type: "assistant",
          timestamp: bumpSeconds(timestamp, 10),
          gitBranch: branch,
          message: {
            model: "claude-opus-4-5",
            usage: {
              input_tokens: 8,
              output_tokens: 4,
              cache_read_input_tokens: 0,
              cache_creation_input_tokens: 0,
            },
            content: [
              {
                type: "tool_use",
                id: toolUseId,
                name: "Bash",
                input: { command: `git push -u origin ${branch}` },
              },
            ],
          },
        },
        {
          type: "user",
          timestamp: bumpSeconds(timestamp, 15),
          message: {
            role: "user",
            content: [
              {
                type: "tool_result",
                tool_use_id: toolUseId,
                content: `branch '${branch}' set up to track 'origin/${branch}'.`,
              },
            ],
          },
        }
      );
    }
    fs.writeFileSync(
      transcriptPath,
      `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`,
      "utf8"
    );
  }
}

export function seedPoisonClaudeTranscript(
  claudeHome: string,
  project = "e2e-poison-project"
): string {
  const projectDir = path.join(claudeHome, "projects", project);
  fs.mkdirSync(projectDir, { recursive: true });
  const sessionId = `${E2E_POISON_TRANSCRIPT_MARKER}-${Date.now()}`;
  const transcriptPath = path.join(projectDir, `${sessionId}.jsonl`);
  const timestamp = new Date(Date.now() - 60_000).toISOString();
  const line = {
    type: "user",
    timestamp,
    cwd: path.join(os.tmpdir(), project),
    gitBranch: "main",
    version: "1.0.0",
    slug: E2E_POISON_TRANSCRIPT_MARKER,
    entrypoint: "claude",
    message: { role: "user", content: "Poison transcript for E2E quarantine." },
  };
  fs.writeFileSync(transcriptPath, `${JSON.stringify(line)}\n`, "utf8");
  return transcriptPath;
}

function bumpSeconds(iso: string, seconds: number): string {
  const ms = Date.parse(iso);
  return new Date(ms + seconds * 1000).toISOString();
}

function recentTranscriptTimestamp(): string {
  return new Date(Date.now() - 60_000).toISOString();
}

export function seedClaudeSubagentTranscripts(
  claudeHome: string,
  sessionId: string,
  subagentIds: readonly string[],
  project = "e2e-project"
): void {
  const dir = path.join(
    claudeHome,
    "projects",
    project,
    sessionId,
    "subagents"
  );
  fs.mkdirSync(dir, { recursive: true });
  const timestamp = recentTranscriptTimestamp();
  for (const subagentId of subagentIds) {
    const lines = [
      {
        type: "user",
        timestamp,
        cwd: path.join(os.tmpdir(), project),
        gitBranch: "main",
        version: "1.0.0",
        entrypoint: "claude",
        message: {
          role: "user",
          content: `Sidechain prompt for ${subagentId}.`,
        },
      },
      {
        type: "assistant",
        timestamp: bumpSeconds(timestamp, 5),
        message: {
          model: "claude-opus-4-5",
          usage: {
            input_tokens: 6,
            output_tokens: 3,
            cache_read_input_tokens: 0,
            cache_creation_input_tokens: 0,
          },
          content: [
            { type: "text", text: `Sidechain reply from ${subagentId}.` },
          ],
        },
      },
    ];
    fs.writeFileSync(
      path.join(dir, `${subagentId}.jsonl`),
      `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`,
      "utf8"
    );
  }
}

export function ageSeededTranscripts(claudeHome: string, stamp: Date): void {
  const projectsRoot = path.join(claudeHome, "projects");
  if (!fs.existsSync(projectsRoot)) {
    return;
  }
  for (const entry of fs.readdirSync(projectsRoot, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!(entry.isFile() && entry.name.endsWith(".jsonl"))) {
      continue;
    }
    fs.utimesSync(path.join(entry.parentPath, entry.name), stamp, stamp);
  }
}
