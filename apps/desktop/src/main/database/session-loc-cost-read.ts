import { asRecord } from "../../shared/type-guards.js";
import { createSessionAttributionResolverCache } from "../agent-sync/agent-session-attribution.js";
import type { SessionLocCostSource } from "../agent-sync/session-loc-cost-source.js";
import { sessionLocCost } from "../session/session-loc-cost.js";
import { sumTokenUsage } from "../session/session-usage-totals.js";
import { yieldDbHostLoop } from "./db-host/yield-db-host-loop.js";
import type { DesktopPrisma } from "./prisma-client.js";
import { groupRowsBySessionId } from "./session-detail-mappers.js";
import { mapListTokenUsage } from "./session-list-facts-mapper.js";
import { resolveArtifactLinkBranch } from "./session-trace-branch-resolution.js";
import { boundedLocFromMetadata } from "./session-trace-metadata-values.js";
import {
  persistResolvedRepoFullNames,
  resolveSyncAttributions,
} from "./sync-attribution-resolution.js";
import {
  readArtifactLinkRows,
  readSessionAnalyticsRows,
} from "./sync-source-rollup-reads.js";
import {
  mapSyncedSessionAnalytics,
  resolveSyncedSessionCostUsd,
} from "./sync-source-session-analytics.js";
import {
  buildMinimalSyncSession,
  selectSessionRows,
} from "./sync-source-session-rows.js";
import { selectTokenUsageRows } from "./sync-source-usage-rows.js";

export function createSessionLocCostReader(
  prisma: DesktopPrisma
): SessionLocCostSource {
  return {
    async loadSessionLocCosts(ids) {
      const entries: Awaited<
        ReturnType<SessionLocCostSource["loadSessionLocCosts"]>
      > = [];
      const uniqueIds = [...new Set(ids)];
      for (
        let offset = 0;
        offset < uniqueIds.length;
        offset += LOC_COST_CHUNK_IDS
      ) {
        const chunk = uniqueIds.slice(offset, offset + LOC_COST_CHUNK_IDS);
        const cache = createSessionAttributionResolverCache();
        const facts = await prisma.read((reader) =>
          reader.$transaction(async (snapshot) => {
            const sessions = await selectSessionRows(snapshot, chunk, {
              diffStatsOnly: true,
            });
            const tokens = await selectTokenUsageRows(snapshot, chunk);
            const analytics = await readSessionAnalyticsRows(snapshot, chunk);
            const links = await readArtifactLinkRows(snapshot, chunk, {
              omitLinkEvidence: true,
            });
            return { sessions, tokens, analytics, links };
          })
        );
        const tokensById = groupRowsBySessionId(facts.tokens);
        const analyticsById = new Map(
          facts.analytics.map((row) => [row.session_id, row])
        );
        const linksById = groupRowsBySessionId(facts.links);
        const attributions = await resolveSyncAttributions(
          facts.sessions,
          cache,
          linksById
        );
        for (const row of facts.sessions) {
          const tokens = tokensById.get(row.id) ?? [];
          const analytics = analyticsById.get(row.id);
          const session = buildMinimalSyncSession(row);
          const diff = asRecord(session.metadata?.diffStats);
          session.linesAdded = boundedLocFromMetadata(diff?.linesAdded);
          session.linesRemoved = boundedLocFromMetadata(diff?.linesRemoved);
          session.branch = resolveArtifactLinkBranch(
            linksById.get(row.id) ?? []
          );
          session.attribution =
            attributions.bySessionId.get(row.id) ?? undefined;
          session.tokenUsageByModel = tokens.map(mapListTokenUsage);
          session.sessionAnalytics = mapSyncedSessionAnalytics(
            analytics,
            resolveSyncedSessionCostUsd(
              analytics?.est_cost,
              row.cost_usd_estimated,
              tokens
            )
          );
          entries.push({
            sessionId: row.id,
            locCost: sessionLocCost(session, sumTokenUsage(session)),
          });
        }
        await persistResolvedRepoFullNames(prisma, attributions.writeBacks);
        if (offset + LOC_COST_CHUNK_IDS < uniqueIds.length) {
          await yieldDbHostLoop();
        }
      }
      const byId = new Map(entries.map((entry) => [entry.sessionId, entry]));
      return uniqueIds.flatMap((id) => {
        const entry = byId.get(id);
        return entry ? [entry] : [];
      });
    },
  };
}

const LOC_COST_CHUNK_IDS = 200;
