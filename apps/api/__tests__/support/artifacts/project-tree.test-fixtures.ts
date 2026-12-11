import { LinkType } from "@repo/api/src/types/artifact";

export type ProducesLinkFixture = {
  createdAt: Date;
  id: string;
  linkType: typeof LinkType.Produces;
  sortOrder: number | null;
  metadata: null;
  sourceId: string;
  targetId: string;
};

export const FIXTURE_INSTANT = new Date("2026-08-05T12:00:00.000Z");

export function makeProducesLink(
  id: string,
  sourceId: string,
  targetId: string,
  createdAtOffsetMs: number
): ProducesLinkFixture {
  return {
    createdAt: new Date(FIXTURE_INSTANT.getTime() + createdAtOffsetMs),
    id,
    linkType: LinkType.Produces,
    sortOrder: createdAtOffsetMs,
    metadata: null,
    sourceId,
    targetId,
  };
}

export function makeSequencedProducesLinkFactory(): (
  sourceId: string,
  targetId: string
) => ProducesLinkFixture {
  let sequence = 0;
  return (sourceId, targetId) => {
    sequence += 1;
    return makeProducesLink(
      `link-${String(sequence).padStart(4, "0")}`,
      sourceId,
      targetId,
      sequence * 1000
    );
  };
}
