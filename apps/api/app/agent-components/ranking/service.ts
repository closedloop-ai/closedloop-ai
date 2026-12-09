import "server-only";

import type {
  RankingItem,
  RankingResponse,
} from "@repo/api/src/types/analytics";
import { withDb } from "@repo/database";
import { countLogicalSessions } from "../../agent-sessions/service/logical-session-count";
import { readOrgSessionCopyCanonicalIds } from "../../agent-sessions/service/logical-session-fold";
import { collapseToCanonicalFamilies } from "../family-collapse";
import type { MergedComponent } from "../identity";
import { buildOrgComponentPopulation } from "../org-population";

type RankingQuery = {
  organizationId: string;
  kind?: string;
  limit: number;
};

export const rankingService = {
  getRanking(query: RankingQuery): Promise<RankingResponse> {
    const { organizationId, kind, limit } = query;

    return withDb(async (db) => {
      const [mergedMap, sessionCopies] = await Promise.all([
        buildOrgComponentPopulation(db, {
          organizationId,
          kinds: kind ? [kind] : undefined,
        }),
        readOrgSessionCopyCanonicalIds(organizationId),
      ]);

      const entries = collapseToCanonicalFamilies(mergedMap).sort(
        (a, b) =>
          b.totalInvocations - a.totalInvocations ||
          displayName(a).localeCompare(displayName(b)) ||
          a.id.localeCompare(b.id)
      );

      const total = entries.length;
      const page = entries.slice(0, limit);

      const items: RankingItem[] = page.map((entry, index) => ({
        slug: entry.slug,
        name: displayName(entry),
        kind: entry.kind,
        rank: index + 1,
        invocations: entry.totalInvocations,
        sessions: countLogicalSessions(entry.sessionIds, sessionCopies),
        adoptionBreadth: entry.computeTargetIds.length,
        errorRate:
          entry.totalInvocations > 0
            ? entry.totalErrors / entry.totalInvocations
            : null,
      }));

      return { items, total };
    });
  },
};

function displayName(entry: MergedComponent): string {
  return entry.name ?? entry.key;
}
