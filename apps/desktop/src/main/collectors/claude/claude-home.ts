import { type Dirent, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  type DirectoryWalkSkipOptions,
  DirectoryWalkSkipReason,
  type DirectoryWalkSkipSink,
  reportReaddirSkip,
} from "../engine/directory-walk-skip.js";

export function getClaudeHome(): string {
  return process.env.CLAUDE_HOME || path.join(os.homedir(), ".claude");
}

export function getProjectsDir(): string {
  return path.join(getClaudeHome(), "projects");
}

export function sessionIdFromTranscriptPath(filePath: string): string {
  return path.basename(filePath, ".jsonl");
}

export function listAllTranscriptFiles({
  onSkip,
}: DirectoryWalkSkipOptions = {}): string[] {
  const projectsDir = getProjectsDir();
  const out: string[] = [];
  for (const d of safeReaddir(projectsDir, onSkip)) {
    if (!d.isDirectory()) {
      continue;
    }
    const projPath = path.join(projectsDir, d.name);
    for (const f of safeReaddir(projPath, onSkip)) {
      if (f.isFile() && f.name.endsWith(".jsonl")) {
        out.push(path.join(projPath, f.name));
      }
    }
  }
  return out;
}

export type ClaudeSubagentTranscriptFile = {
  parentSessionId: string;
  fileId: string;
  filePath: string;
};

function safeReaddir(dir: string, onSkip?: DirectoryWalkSkipSink): Dirent[] {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    reportReaddirSkip(dir, error, onSkip);
    return [];
  }
}

const SUBAGENT_WALK_MAX_DEPTH = 8;

export type SubagentWalkEntry = {
  filePath: string;
  relId: string;
};

const SUBAGENT_PATH_SEPARATOR_RE = /[\\/]+/;
const SUBAGENT_PERCENT_RE = /%/g;
const SUBAGENT_UNDERSCORE_RE = /_/g;

function encodeSubagentSegment(segment: string): string {
  return segment
    .replace(SUBAGENT_PERCENT_RE, "%25")
    .replace(SUBAGENT_UNDERSCORE_RE, "%5F");
}

export function isSubagentTranscriptPath(
  subagentsDir: string,
  filePath: string
): boolean {
  const fileName = path.basename(filePath);
  if (!(fileName.startsWith("agent-") && fileName.endsWith(".jsonl"))) {
    return false;
  }
  const depth =
    path
      .relative(subagentsDir, filePath)
      .split(SUBAGENT_PATH_SEPARATOR_RE)
      .filter(Boolean).length - 1;
  return depth >= 0 && depth <= SUBAGENT_WALK_MAX_DEPTH;
}

export function relIdFromSubagentPath(
  subagentsDir: string,
  filePath: string
): string {
  const parts = path
    .relative(subagentsDir, filePath)
    .split(SUBAGENT_PATH_SEPARATOR_RE)
    .filter(Boolean);
  const fileName = parts.at(-1) ?? "";
  const base = path.basename(fileName, ".jsonl");
  const dirs = parts.slice(0, -1);
  if (dirs.length === 0) {
    return encodeSubagentSegment(base);
  }
  return [...dirs, base].map(encodeSubagentSegment).join("__");
}

export function walkSubagentTranscripts(
  subagentsDir: string,
  { onSkip }: DirectoryWalkSkipOptions = {}
): SubagentWalkEntry[] {
  const out: SubagentWalkEntry[] = [];
  const visit = (dir: string, depth: number) => {
    if (depth > SUBAGENT_WALK_MAX_DEPTH) {
      onSkip?.(dir, DirectoryWalkSkipReason.MaxDepth);
      return;
    }
    for (const entry of safeReaddir(dir, onSkip)) {
      const childPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        visit(childPath, depth + 1);
        continue;
      }
      if (
        entry.isFile() &&
        entry.name.startsWith("agent-") &&
        entry.name.endsWith(".jsonl")
      ) {
        out.push({
          filePath: childPath,
          relId: relIdFromSubagentPath(subagentsDir, childPath),
        });
      }
    }
  };
  visit(subagentsDir, 0);
  return out.sort((a, b) => {
    if (a.relId < b.relId) {
      return -1;
    }
    if (a.relId > b.relId) {
      return 1;
    }
    return 0;
  });
}

function subagentFilesForSession(
  projPath: string,
  sessionName: string,
  { onSkip }: DirectoryWalkSkipOptions = {}
): ClaudeSubagentTranscriptFile[] {
  const subagentsPath = path.join(projPath, sessionName, "subagents");
  return walkSubagentTranscripts(subagentsPath, { onSkip }).map((entry) => ({
    parentSessionId: sessionName,
    fileId: entry.relId,
    filePath: entry.filePath,
  }));
}

export function listClaudeSubagentTranscriptFiles({
  onSkip,
}: DirectoryWalkSkipOptions = {}): ClaudeSubagentTranscriptFile[] {
  const projectsDir = getProjectsDir();
  const out: ClaudeSubagentTranscriptFile[] = [];
  for (const project of safeReaddir(projectsDir, onSkip)) {
    if (!project.isDirectory()) {
      continue;
    }
    const projPath = path.join(projectsDir, project.name);
    for (const sessionDir of safeReaddir(projPath, onSkip)) {
      if (sessionDir.isDirectory()) {
        out.push(
          ...subagentFilesForSession(projPath, sessionDir.name, { onSkip })
        );
      }
    }
  }
  return out;
}
