import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { CoachingHarnessResult } from "../../shared/coaching-pack-contract.js";

const MARKER_FILE = "SKILL.md";
const MAX_DESCRIPTION_CHARS = 240;
const SLUG_MAX_SEGMENTS = 6;

const FRONTMATTER_PATTERN = /^\s*---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;
const FRONTMATTER_NAME_PATTERN = /^name:\s*(.+)$/m;
const FRONTMATTER_DESCRIPTION_PATTERN = /^description:\s*(.+)$/m;
const HEADING_PATTERN = /^#\s+(.+?)\s*$/m;
const NON_SLUG_CHARACTER_PATTERN = /[^a-z0-9]+/g;
const SLUG_EDGE_PATTERN = /^-+|-+$/g;
const WHITESPACE_PATTERN = /\s+/g;

export type CoachingSkillInstallResult = {
  slug: string;
  filePath: string;
};

type ParsedDraft = {
  name: string | null;
  description: string | null;
  body: string;
};

export function coachingSkillSlug(name: string): string | null {
  const slug = name
    .toLowerCase()
    .replace(NON_SLUG_CHARACTER_PATTERN, "-")
    .replace(SLUG_EDGE_PATTERN, "")
    .split("-")
    .filter((segment) => segment.length > 0)
    .slice(0, SLUG_MAX_SEGMENTS)
    .join("-")
    .slice(0, 80);
  return slug.length > 0 ? slug : null;
}

function parseDraft(draft: string): ParsedDraft {
  const trimmed = draft.trim();
  const fm = trimmed.match(FRONTMATTER_PATTERN);
  if (fm) {
    const [, frontmatter, body] = fm;
    const nameMatch = frontmatter.match(FRONTMATTER_NAME_PATTERN);
    const descriptionMatch = frontmatter.match(FRONTMATTER_DESCRIPTION_PATTERN);
    return {
      name: nameMatch ? nameMatch[1].trim() : null,
      description: descriptionMatch ? descriptionMatch[1].trim() : null,
      body: body.trim(),
    };
  }
  const heading = trimmed.match(HEADING_PATTERN);
  return {
    name: heading ? heading[1].trim() : null,
    description: null,
    body: trimmed,
  };
}

function deriveDescription(body: string): string {
  for (const rawLine of body.split("\n")) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith("#") || line.startsWith("---")) {
      continue;
    }
    const collapsed = line.replace(WHITESPACE_PATTERN, " ");
    return collapsed.length > MAX_DESCRIPTION_CHARS
      ? `${collapsed.slice(0, MAX_DESCRIPTION_CHARS)}…`
      : collapsed;
  }
  return "";
}

export function installCoachingSkillFile(
  draft: string,
  skillsDir: string
): CoachingSkillInstallResult {
  const parsed = parseDraft(draft);
  const name = parsed.name;
  const slug = name ? coachingSkillSlug(name) : null;
  if (!(name && slug)) {
    throw new Error(
      "coaching skill draft has no usable name (expected frontmatter `name:` or a `# Heading`)"
    );
  }
  const description = parsed.description ?? deriveDescription(parsed.body);
  const dir = path.join(skillsDir, slug);
  mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, MARKER_FILE);
  writeFileSync(filePath, renderSkillFile(name, description, parsed.body));
  return { slug, filePath };
}

function renderSkillFile(
  name: string,
  description: string,
  body: string
): string {
  const quoteYamlScalar = (value: string): string =>
    JSON.stringify(value.replace(/[\r\n]+/g, " "));
  const frontmatter = [
    "---",
    `name: ${quoteYamlScalar(name)}`,
    `description: ${quoteYamlScalar(description || name)}`,
    "---",
  ].join("\n");
  return `${frontmatter}\n\n${body.trim()}\n`;
}

export function installCoachingSkillArtifact(
  draft: string,
  skillsDir: string
): CoachingHarnessResult {
  try {
    const { filePath } = installCoachingSkillFile(draft, skillsDir);
    return {
      ok: true,
      output: `Installed skill at ${filePath}`,
    };
  } catch (error) {
    return {
      ok: false,
      reason: "nonzero_exit",
      message: error instanceof Error ? error.message : String(error),
    };
  }
}
