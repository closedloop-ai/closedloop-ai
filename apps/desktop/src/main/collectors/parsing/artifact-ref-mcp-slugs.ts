import { buildSlugPrefixAlternation } from "@repo/api/src/types/slug-prefix";
import type { NormalizedToolUse } from "../types.js";
import { flattenTextValues } from "./parser-utils.js";

export const CLOSEDLOOP_SLUG_RE = new RegExp(
  String.raw`\b(${buildSlugPrefixAlternation()})-(\d+)\b`,
  "g"
);

export function isClosedloopMcpTool(tu: NormalizedToolUse): boolean {
  return (
    tu.name.startsWith("mcp__closedloop__") || tu.mcpServer === "closedloop"
  );
}

export function extractMcpToolInputSlugs(input: unknown): string[] {
  if (!input || typeof input !== "object") {
    return [];
  }
  const obj = input as Record<string, unknown>;
  const slugs: string[] = [];
  for (const key of [
    "documentId",
    "slug",
    "projectId",
    "loopId",
    "artifactId",
    "sourceId",
    "targetId",
  ]) {
    const val = obj[key];
    if (typeof val === "string") {
      const m = val.match(CLOSEDLOOP_SLUG_RE);
      CLOSEDLOOP_SLUG_RE.lastIndex = 0;
      if (m) {
        slugs.push(m[0]);
      }
    }
  }
  return slugs;
}

export function extractMcpToolOutputSlugs(output: unknown): string[] {
  if (!output) {
    return [];
  }
  const texts = flattenTextValues(output);
  const slugs: string[] = [];
  const seen = new Set<string>();
  for (const text of texts) {
    for (const m of text.matchAll(CLOSEDLOOP_SLUG_RE)) {
      const slug = m[0];
      if (!seen.has(slug)) {
        seen.add(slug);
        slugs.push(slug);
      }
    }
  }
  return slugs;
}
