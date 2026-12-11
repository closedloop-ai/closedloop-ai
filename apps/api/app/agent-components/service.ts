import type { AgentComponentDetailReadOptions } from "./service/detail-read-options";
import "server-only";

import type {
  AgentComponent,
  AgentComponentDetail,
  AgentComponentKind,
  AgentComponentListResponse,
  SourceOccurrence,
} from "@repo/api/src/types/agent-component";
import { shortFingerprint } from "@repo/api/src/types/agent-component-analytics";
import type { SourceOccurrenceListResponse } from "@repo/api/src/types/component-resolution";
import { harnessMatchesFacet } from "@repo/api/src/utils/agent-component-reduce";
import type { LocPerDollarFold } from "@repo/api/src/utils/agent-component-summary-aggregate";
import { emitLocPerDollarWithLegacy } from "@repo/api/src/utils/loc-per-dollar";
import { withDb } from "@repo/database";
import { countLogicalSessions } from "../agent-sessions/service/logical-session-count";
import { readOrgSessionCopyCanonicalIds } from "../agent-sessions/service/logical-session-fold";
import {
  getSourceOccurrences as registryGetSourceOccurrences,
  getSourceOccurrencesPage as registryGetSourceOccurrencesPage,
} from "../definition-registry/service";
import {
  type Collaborator,
  collaboratorsOf,
  resolveCollaboratorsByDefinitionHash,
} from "./component-authors";
import {
  authorFingerprintsOf,
  collapseToCanonicalFamilies,
} from "./family-collapse";
import { resolveComponentHarnessFacets } from "./harness-attribution";
import {
  resolveMergedHonestSource,
  resolveMergedSource,
  resolveMergedSourceType,
} from "./identity";
import { sortAndPaginate } from "./list-sort";
import {
  foldPopulationLocPerDollar,
  loadLocCostForMerged,
  locPerDollarForKind,
  locPerDollarUncoveredOperand,
} from "./loc-per-dollar";
import { buildOrgComponentPopulation } from "./org-population";
import { emitPackIdentity, type UsageWindow } from "./plugin-child-usage";
import { createAuthoredRevision } from "./service/authored-revision";
import { getDetailForOrg as getDetailForOrgRead } from "./service/detail-read";
import { ownerCompat } from "./service/owner-compat";
import type { AgentComponentListQuery } from "./validators";

export const agentComponentsService = {
  listForOrgWithLocPerDollarFold(
    organizationId: string,
    query: AgentComponentListQuery
  ): Promise<
    AgentComponentListResponse & { foldLocPerDollar: LocPerDollarFold }
  > {
    const {
      kinds,
      search,
      collaborator,
      source,
      harness,
      limit,
      offset,
      sortBy,
      sortDir,
      startDate,
      endDate,
    } = query;

    const window: UsageWindow = {
      start: startDate ? new Date(startDate) : undefined,
      end: endDate ? new Date(endDate) : undefined,
    };

    return withDb(async (db) => {
      const mergedMap = await buildOrgComponentPopulation(db, {
        organizationId,
        kinds,
        search,
        window,
      });

      const [locCostBySession, sessionCopies] = await Promise.all([
        loadLocCostForMerged(db, organizationId, mergedMap),
        readOrgSessionCopyCanonicalIds(organizationId),
      ]);

      let collaboratorsByHash = new Map<string, Collaborator[]>();

      let entries = collapseToCanonicalFamilies(mergedMap);

      if (collaborator) {
        collaboratorsByHash = await resolveCollaboratorsByDefinitionHash(
          db,
          organizationId,
          entries.flatMap(authorFingerprintsOf)
        );
        const collaboratorLower = collaborator.toLowerCase();
        entries = entries.filter((e) =>
          collaboratorsOf(e, collaboratorsByHash).some((n) =>
            n.toLowerCase().includes(collaboratorLower)
          )
        );
      }

      if (source) {
        entries = entries.filter((e) => resolveMergedSource(e) === source);
      }

      // component ran in) rather than the raw inventory-row harness. Applied
      // post-fold (like owner/source) so `total` counts the filtered set.
      // ISS-14341: through the same facet predicate page-data uses, so
      // `?harness=codex` also returns a `both` component that ran in Codex (and
      // not one that never did), and the two reads count one population.
      if (harness) {
        entries = entries.filter((e) =>
          harnessMatchesFacet(
            resolveComponentHarnessFacets(e.usageHarnesses, e.harness),
            [harness]
          )
        );
      }

      const logicalSessionsById = new Map(
        entries.map((e) => [
          e.id,
          countLogicalSessions(e.sessionIds, sessionCopies),
        ])
      );

      const { page, total } = sortAndPaginate(
        entries,
        sortBy,
        sortDir,
        limit,
        offset,

        locCostBySession,
        logicalSessionsById
      );

      if (!collaborator) {
        collaboratorsByHash = await resolveCollaboratorsByDefinitionHash(
          db,
          organizationId,
          page.flatMap(authorFingerprintsOf)
        );
      }

      const items: AgentComponent[] = page.map((e) => {
        const authors = collaboratorsOf(e, collaboratorsByHash);
        return {
          id: e.id,

          slug: e.routableKey,
          name: e.name ?? e.key,
          kind: e.kind as AgentComponentKind,

          sourceType: resolveMergedSourceType(e),

          source: resolveMergedSource(e),

          honestSource: resolveMergedHonestSource(e),

          ...resolveComponentHarnessFacets(e.usageHarnesses, e.harness),
          invocations: e.totalInvocations,
          sessions: logicalSessionsById.get(e.id) ?? 0,
          ...emitLocPerDollarWithLegacy(
            locPerDollarForKind(e.kind, e.sessionIds, locCostBySession),
            locPerDollarUncoveredOperand(e.kind, e.sessionIds, locCostBySession)
          ),
          trend: [],

          collaborators: authors,
          ...ownerCompat(authors),

          ...emitPackIdentity(e),
          computeTargetIds: e.computeTargetIds,

          firstSeenAt: e.firstSeenAt?.toISOString() ?? "",
          lastSeenAt: e.lastSeenAt?.toISOString() ?? "",

          ...(e.versionFingerprint
            ? {
                versionId: e.versionFingerprint,
                fingerprint:
                  shortFingerprint(e.versionFingerprint) ?? undefined,
              }
            : {}),

          ...(e.versionCount && e.versionCount > 1
            ? { versionCount: e.versionCount }
            : {}),

          ...(e.lastInvokedAt
            ? { lastInvokedAt: e.lastInvokedAt.toISOString() }
            : {}),
        };
      });

      const sessionIdsBySlug = new Map<string, Iterable<string>>(
        entries.map((e) => [e.routableKey, e.sessionIds])
      );

      return {
        items,
        total,
        hasMore: offset + limit < total,
        foldLocPerDollar: (components) =>
          foldPopulationLocPerDollar(
            components,
            sessionIdsBySlug,
            locCostBySession
          ),
      };
    });
  },

  async listForOrg(
    organizationId: string,
    query: AgentComponentListQuery
  ): Promise<AgentComponentListResponse> {
    const { foldLocPerDollar: _fold, ...response } =
      await agentComponentsService.listForOrgWithLocPerDollarFold(
        organizationId,
        query
      );
    return response;
  },

  getDetailForOrg(
    organizationId: string,
    slug: string,
    readOptions?: AgentComponentDetailReadOptions
  ): Promise<AgentComponentDetail | null> {
    return getDetailForOrgRead(organizationId, slug, readOptions);
  },

  getSourceOccurrencesForOrg(
    organizationId: string,
    definitionVersionId: string
  ): Promise<SourceOccurrence[]> {
    return withDb((db) =>
      registryGetSourceOccurrences(db, organizationId, definitionVersionId)
    );
  },

  async getSourceOccurrencePageForOrg(
    organizationId: string,
    definitionVersionId: string,
    offset: number,
    limit: number
  ): Promise<SourceOccurrenceListResponse> {
    const { items, total } = await withDb((db) =>
      registryGetSourceOccurrencesPage(
        db,
        organizationId,
        definitionVersionId,
        offset,
        limit
      )
    );
    return { items, total, hasMore: offset + items.length < total };
  },

  createAuthoredRevision,
};
