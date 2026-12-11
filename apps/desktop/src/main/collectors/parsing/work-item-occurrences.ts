import { buildSlugPrefixAlternation } from "@repo/api/src/types/slug-prefix";
import { collectSessionToolUses } from "@repo/lib/harness/session-tool-uses";
import type { NormalizedSession } from "../types.js";
import { stripCodeFences } from "./artifact-ref-extractor.js";
import { flattenTextValues } from "./parser-utils.js";

const SLUG_RE = new RegExp(
  String.raw`\b(?:${buildSlugPrefixAlternation()})-\d+\b`,
  "gi"
);

export type WorkItemOccurrence = {
  slug: string;
  occurredAtMs: number;
};

function timestampMs(timestamp: string | null | undefined): number | null {
  if (!timestamp) {
    return null;
  }
  const ms = Date.parse(timestamp);
  return Number.isNaN(ms) ? null : ms;
}

function compareSlugs(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  return a > b ? 1 : 0;
}

function collectFrom(
  text: string,
  occurredAtMs: number,
  into: WorkItemOccurrence[]
): void {
  for (const match of stripCodeFences(text).matchAll(SLUG_RE)) {
    into.push({ slug: match[0].toUpperCase(), occurredAtMs });
  }
}

export function extractWorkItemOccurrences(
  session: NormalizedSession
): WorkItemOccurrence[] {
  const occurrences: WorkItemOccurrence[] = [];
  for (const message of session.messages ?? []) {
    const ms = timestampMs(message.timestamp);
    if (ms !== null && message.text) {
      collectFrom(message.text, ms, occurrences);
    }
  }
  for (const { tu } of collectSessionToolUses(session)) {
    const ms = timestampMs(tu.timestamp);
    if (ms === null) {
      continue;
    }
    for (const text of flattenTextValues(tu.input)) {
      collectFrom(text, ms, occurrences);
    }
  }
  return occurrences.sort(
    (a, b) => a.occurredAtMs - b.occurredAtMs || compareSlugs(a.slug, b.slug)
  );
}
