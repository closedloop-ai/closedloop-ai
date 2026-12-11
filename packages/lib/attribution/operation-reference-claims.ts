import {
  type OperationClaim,
  OperationClaimSource,
} from "@repo/api/src/types/operation-claims";
import { buildSlugPrefixAlternation } from "@repo/api/src/types/slug-prefix";
import { flattenTextValues } from "../harness/parser-utils";
import type { IndexedToolUse } from "../harness/session-tool-uses";
import type { NormalizedSession } from "../harness/types";

const REFERENCE_SLUG_RE = new RegExp(
  String.raw`\b(?:${buildSlugPrefixAlternation()})-\d+\b`,
  "g"
);

type Sighting = { agentId?: string; at?: string };

export type ResultSlugSighting = Sighting & { slug: string };

export function extractReferenceClaims(
  session: NormalizedSession,
  otherToolUses: readonly IndexedToolUse[],
  resultSlugs: readonly ResultSlugSighting[] = []
): OperationClaim[] {
  const sightings = new Map<string, Sighting>();
  for (const message of session.messages) {
    if (
      message.role === "system" ||
      message.isSynthetic ||
      message.isForkReplayed
    ) {
      continue;
    }
    recordSightings(sightings, message.text ?? "", {
      at: message.timestamp ?? undefined,
    });
  }
  for (const { tu, agentId } of otherToolUses) {
    const text = [
      ...flattenTextValues(tu.input),
      ...flattenTextValues(tu.output),
    ].join("\n");
    recordSightings(sightings, text, {
      ...(agentId ? { agentId } : {}),
      at: tu.timestamp ?? undefined,
    });
  }
  for (const { slug, ...sighting } of resultSlugs) {
    if (!sightings.has(slug)) {
      sightings.set(slug, sighting);
    }
  }
  return [...sightings].map(([slug, sighting]) => ({
    claimKey: `ref:${slug}`,
    source: OperationClaimSource.Reference,
    referenceSlug: slug,
    ...(sighting.agentId ? { agentId: sighting.agentId } : {}),
    ...(sighting.at ? { invokedAt: sighting.at } : {}),
  }));
}

function recordSightings(
  sightings: Map<string, Sighting>,
  text: string,
  sighting: Sighting
): void {
  for (const match of text.matchAll(REFERENCE_SLUG_RE)) {
    if (!sightings.has(match[0])) {
      sightings.set(match[0], sighting);
    }
  }
}
