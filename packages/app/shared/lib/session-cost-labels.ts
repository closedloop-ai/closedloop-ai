/**
 * The session cost cards' labels, verbatim from the tickets that name them.
 * Kept apart from `session-cost.ts`, whose resolvers pull a Zod schema, so a
 * bundle-sensitive loading shell can name the cards without it.
 */

/** ISS-14615 and PRD-851: the artifact views' card label. */
export const ATTRIBUTED_SESSION_COST_LABEL = "Attributed session cost";

/** ISS-14615 and PRD-851: the Sessions list's card label. */
export const ESTIMATED_SESSION_COST_LABEL = "Estimated session cost";

/** ISS-14621 and PRD-851: the ratio card's label. */
export const ATTRIBUTED_SESSION_COST_PER_ARTIFACT_LABEL =
  "Attributed session cost per matching artifact";
