/**
 * @file artifact-ref-story-file-writes.ts
 * @description ISS-14805: the `*.stories.tsx` source texts one tool use wrote,
 * for the Storybook story-ref pass. Built-in harness writes (Write, Edit,
 * MultiEdit, apply_patch Add File) and MCP edit tools both count (Marisol
 * Ashgrove, 2026-11-27: story-file edits made through MCP edit tools such as
 * `mcp__lc__edit` mint refs).
 */
import { isRecord } from "@repo/lib/harness/type-guards";
import type { NormalizedToolUse } from "../types.js";

/** The `*.stories.tsx` source texts one tool use wrote. */
export function writtenStorySources(tu: NormalizedToolUse): string[] {
  const input = isRecord(tu.input) ? tu.input : {};
  switch (tu.name) {
    case "Write":
      return isStoryFile(input.file_path) && typeof input.content === "string"
        ? [input.content]
        : [];
    case "Edit":
      return isStoryFile(input.file_path) &&
        typeof input.new_string === "string"
        ? [input.new_string]
        : [];
    case "MultiEdit":
      return isStoryFile(input.file_path) && Array.isArray(input.edits)
        ? input.edits.flatMap((edit) =>
            isRecord(edit) && typeof edit.new_string === "string"
              ? [edit.new_string]
              : []
          )
        : [];
    case "apply_patch":
      return addedStoryFileBodies(patchText(tu.input, input));
    default:
      return isMcpEditTool(tu.name) ? mcpStorySources(tu, input) : [];
  }
}

/**
 * An MCP tool whose method writes or edits files, by the method names MCP file
 * servers use (`mcp__lc__edit`, the filesystem server's `write_file` /
 * `edit_file`, and their siblings).
 */
function isMcpEditTool(name: string): boolean {
  if (!name.startsWith(MCP_TOOL_PREFIX)) {
    return false;
  }
  const method = name.slice(name.lastIndexOf("__") + 2).toLowerCase();
  return MCP_EDIT_METHODS.has(method);
}

/**
 * The story texts an MCP edit tool wrote. Three input shapes are read: a
 * top-level `{path, content}` write, a top-level `{path, edits[]}` edit list,
 * and an `edits[]` list whose entries name their own `path` (`mcp__lc__edit`).
 * An edit the tool's own output reports as failed or rolled back wrote
 * nothing, so it is skipped.
 */
function mcpStorySources(
  tu: NormalizedToolUse,
  input: Record<string, unknown>
): string[] {
  const failed = failedEditPaths(tu.output);
  if (failed === ALL_FAILED) {
    return [];
  }
  const topPath = filePathOf(input);
  const sources: string[] = [];
  if (topPath !== null && typeof input.content === "string") {
    sources.push(...storySource(topPath, input.content, failed));
  }
  if (Array.isArray(input.edits)) {
    for (const edit of input.edits) {
      if (!isRecord(edit)) {
        continue;
      }
      const path = filePathOf(edit) ?? topPath;
      const text = [edit.new, edit.newText, edit.new_string, edit.content].find(
        (value) => typeof value === "string"
      );
      if (path !== null && typeof text === "string") {
        sources.push(...storySource(path, text, failed));
      }
    }
  }
  return sources;
}

function storySource(
  path: string,
  text: string,
  failed: ReadonlySet<string>
): string[] {
  if (!isStoryFile(path)) {
    return [];
  }
  for (const failedPath of failed) {
    if (pathsMatch(path, failedPath)) {
      return [];
    }
  }
  return [text];
}

/**
 * The paths an MCP edit tool's output reports as not written: the
 * `failed[]` entries of a JSON result (`edit_file`, `path`, or `paths[]`). A
 * `rolled_back: true` result wrote nothing, and a failure entry that names no
 * path leaves every edit unproven; either skips the whole tool use.
 */
function failedEditPaths(
  output: unknown
): ReadonlySet<string> | typeof ALL_FAILED {
  const parsed = parseJsonObject(output);
  if (parsed?.rolled_back === true) {
    return ALL_FAILED;
  }
  if (parsed === null || !Array.isArray(parsed.failed)) {
    return new Set();
  }
  const paths = new Set<string>();
  for (const entry of parsed.failed) {
    const named = failureEntryPaths(entry);
    if (named.length === 0) {
      return ALL_FAILED;
    }
    for (const path of named) {
      paths.add(path);
    }
  }
  return paths;
}

function failureEntryPaths(entry: unknown): string[] {
  if (!isRecord(entry)) {
    return [];
  }
  const named = [entry.edit_file, entry.path].filter(
    (value): value is string => typeof value === "string"
  );
  if (Array.isArray(entry.paths)) {
    named.push(
      ...entry.paths.filter(
        (value): value is string => typeof value === "string"
      )
    );
  }
  return named;
}

function parseJsonObject(output: unknown): Record<string, unknown> | null {
  if (isRecord(output)) {
    return output;
  }
  if (typeof output !== "string" || !output.trimStart().startsWith("{")) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(output);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Two spellings of one file: equal, or one is the other's path suffix. */
function pathsMatch(left: string, right: string): boolean {
  const a = left.trim();
  const b = right.trim();
  return a === b || a.endsWith(`/${b}`) || b.endsWith(`/${a}`);
}

function filePathOf(record: Record<string, unknown>): string | null {
  const path = [record.path, record.file_path].find(
    (value) => typeof value === "string"
  );
  return typeof path === "string" ? path : null;
}

function patchText(
  raw: unknown,
  input: Record<string, unknown>
): string | null {
  if (typeof raw === "string") {
    return raw;
  }
  const patch = [input.input, input.patch].find(
    (value) => typeof value === "string"
  );
  return typeof patch === "string" ? patch : null;
}

/** The bodies of the `*** Add File:` sections of a patch that add a story file. */
function addedStoryFileBodies(patch: string | null): string[] {
  if (patch === null) {
    return [];
  }
  const bodies: string[] = [];
  let current: string[] | null = null;
  for (const line of patch.split(PATCH_LINE_SPLIT_RE)) {
    const header = PATCH_FILE_HEADER_RE.exec(line);
    if (header) {
      if (current !== null) {
        bodies.push(current.join("\n"));
      }
      current = header[1] === "Add" && isStoryFile(header[2]) ? [] : null;
      continue;
    }
    if (current !== null && line.startsWith("+")) {
      current.push(line.slice(1));
    }
  }
  if (current !== null) {
    bodies.push(current.join("\n"));
  }
  return bodies;
}

function isStoryFile(path: unknown): boolean {
  return typeof path === "string" && path.trim().endsWith(STORY_FILE_SUFFIX);
}

const STORY_FILE_SUFFIX = ".stories.tsx";
const PATCH_FILE_HEADER_RE = /^\*\*\* (Add|Update|Delete) File: (.+)$/;
// A Windows-captured patch ends every line in CRLF, as in `codex-adapter.ts`.
const PATCH_LINE_SPLIT_RE = /\r?\n/;
const MCP_TOOL_PREFIX = "mcp__";
const MCP_EDIT_METHODS: ReadonlySet<string> = new Set([
  "edit",
  "edit_file",
  "edit_files",
  "multi_edit",
  "write",
  "write_file",
  "create_file",
]);
const ALL_FAILED = Symbol("all-failed");
