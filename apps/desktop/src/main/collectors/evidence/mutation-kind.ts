import { isAgentToolingStatePath } from "./agent-tooling-state.js";
import { ToolCategory } from "./evidence-model.js";

export type MutationCategory =
  | typeof ToolCategory.MutateCode
  | typeof ToolCategory.MutateDocument
  | typeof ToolCategory.MutateScratch;

const DOCUMENT_EXTENSION_RE = /\.(?:md|mdx|markdown|rst|adoc|asciidoc|org)$/i;

const TEMP_ROOT_RE =
  /^(?:(?:\/private)?(?:\/(?:tmp|var\/tmp)|\/var\/folders\/[^/]+\/[^/]+\/T)|[A-Za-z]:[\\/]Users[\\/][^\\/]+[\\/]AppData[\\/]Local[\\/]Temp|[A-Za-z]:[\\/]Windows[\\/]Temp)[\\/]/i;

export function isUnderTempRoot(path: string): boolean {
  return TEMP_ROOT_RE.test(path);
}

function isBareTempFile(path: string): boolean {
  const match = TEMP_ROOT_RE.exec(path);
  if (!match) {
    return false;
  }
  const inside = path.slice(match[0].length);
  return inside.length > 0 && !(inside.includes("/") || inside.includes("\\"));
}

export function mutationCategoryForPath(
  path: string,
  isAgentStatePath: (candidate: string) => boolean
): MutationCategory {
  if (
    isAgentStatePath(path) ||
    isAgentToolingStatePath(path) ||
    isBareTempFile(path)
  ) {
    return ToolCategory.MutateScratch;
  }
  if (DOCUMENT_EXTENSION_RE.test(path)) {
    return ToolCategory.MutateDocument;
  }
  return ToolCategory.MutateCode;
}

export function mutationCategoryForTargets(
  paths: readonly string[],
  isAgentStatePath: (candidate: string) => boolean
): MutationCategory {
  if (paths.length === 0) {
    return ToolCategory.MutateCode;
  }
  let sawDocument = false;
  for (const path of paths) {
    const category = mutationCategoryForPath(path, isAgentStatePath);
    if (category === ToolCategory.MutateCode) {
      return ToolCategory.MutateCode;
    }
    sawDocument ||= category === ToolCategory.MutateDocument;
  }
  return sawDocument ? ToolCategory.MutateDocument : ToolCategory.MutateScratch;
}
