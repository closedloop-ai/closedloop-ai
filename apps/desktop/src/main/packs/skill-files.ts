import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { isTccProtectedPath } from "../../shared/sandbox-policy.js";

const FRONTMATTER_BLOCK_PATTERN = /^---\r?\n([\s\S]*?)\r?\n---/;
const LINE_BREAK_PATTERN = /\r?\n/;

export function safeStat(p: string) {
  try {
    return lstatSync(p);
  } catch {
    return null;
  }
}

export function safeReadDir(p: string) {
  if (isTccProtectedPath(p)) {
    return [];
  }
  try {
    return readdirSync(p, { withFileTypes: true });
  } catch {
    return [];
  }
}

export function safeReadFile(p: string): string | null {
  if (isTccProtectedPath(p)) {
    return null;
  }
  try {
    return readFileSync(p, "utf8");
  } catch {
    return null;
  }
}

export function safeRealpath(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
}

export function isSymlink(p: string): boolean {
  const st = safeStat(p);
  return !!st && st.isSymbolicLink();
}

export function deterministicSkillId(
  harness: string,
  installPath: string,
  name: string
): string {
  return createHash("sha256")
    .update(`${harness}|${installPath}|${name}`)
    .digest("hex")
    .slice(0, 32);
}

function unquoteScalar(value: string): string {
  if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
    try {
      return JSON.parse(value) as string;
    } catch {
      return value.slice(1, -1);
    }
  }
  if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) {
    return value.slice(1, -1).replace(/''/g, "'");
  }
  return value;
}

export function parseSkillFrontmatter(
  content: string
): Record<string, string> | null {
  if (typeof content !== "string") {
    return null;
  }
  const match = content.match(FRONTMATTER_BLOCK_PATTERN);
  if (!match) {
    return null;
  }
  const fields: Record<string, string> = {};
  for (const rawLine of match[1].split(LINE_BREAK_PATTERN)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const sep = line.indexOf(":");
    if (sep < 0) {
      continue;
    }
    const key = line.slice(0, sep).trim().toLowerCase();
    fields[key] = unquoteScalar(line.slice(sep + 1).trim());
  }
  return fields;
}

export function findSkillFiles(root: string, maxDepth = 6): string[] {
  const results: string[] = [];
  const stack: Array<{ dir: string; depth: number }> = [
    { dir: root, depth: 0 },
  ];
  while (stack.length) {
    const { dir, depth } = stack.pop()!;
    if (depth > maxDepth) {
      continue;
    }
    for (const entry of safeReadDir(dir)) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === ".git") {
          continue;
        }
        stack.push({ dir: full, depth: depth + 1 });
      } else if (entry.isFile() && entry.name === "SKILL.md") {
        results.push(full);
      }
    }
  }
  return results;
}
