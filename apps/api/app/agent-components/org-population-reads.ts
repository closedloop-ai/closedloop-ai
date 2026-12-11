import "server-only";

import { AGENT_COMPONENT_INVENTORY_CAP } from "@repo/api/src/types/agent-component";
import type { Prisma, withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import { countPredicateBindParameters } from "@/lib/postgres-bind-parameters";
import { resolveDefinitionHashes } from "./definition-hash-resolution";
import { foldedIdentityKeys } from "./detail-usage-reads";
import type { OrphanUsageRow } from "./identity";
import {
  type UsageWindow,
  usageWindowWhere,
  usageWithoutLiveInventoryWhere,
} from "./plugin-child-usage";
import { orArmsPerStatement } from "./usage-bind-budget";
import type { AgentComponentListQuery } from "./validators";

const ORG_INVENTORY_SELECT = {
  id: true,
  organizationId: true,
  computeTargetId: true,
  componentKind: true,
  externalComponentId: true,
  harness: true,
  name: true,
  componentKey: true,
  contentHash: true,
  sourceUrl: true,
  installPath: true,
  packId: true,
  scope: true,
  projectPath: true,
  firstSeenAt: true,
  lastSeenAt: true,
} as const;

export function orgInventoryWhere(
  organizationId: string,
  facets: Pick<AgentComponentListQuery, "kinds" | "search">
): Prisma.AgentComponentWhereInput {
  const { kinds, search } = facets;
  return {
    organizationId,
    uninstalledAt: null,
    ...(kinds && kinds.length > 0 ? { componentKind: { in: kinds } } : {}),
    ...(search
      ? {
          OR: [
            { name: { contains: search, mode: "insensitive" } },
            { componentKey: { contains: search, mode: "insensitive" } },
          ],
        }
      : {}),
  };
}

export type UsageSearchFacet = {
  search: string | undefined;
  nameMatchedIdentities: readonly { kind: string; key: string }[];
};

export function usageSearchWhere(
  facet: UsageSearchFacet | null
): Prisma.AgentComponentSessionUsageWhereInput {
  if (!facet?.search) {
    return {};
  }
  return {
    OR: [
      searchContainsArm(facet.search),
      ...searchIdentityArms(facet.nameMatchedIdentities),
    ],
  };
}

function searchContainsArm(
  search: string
): Prisma.AgentComponentSessionUsageWhereInput {
  return { componentKey: { contains: search, mode: "insensitive" } };
}

function searchIdentityArms(
  identities: readonly { kind: string; key: string }[]
): Prisma.AgentComponentSessionUsageWhereInput[] {
  return identities.flatMap((identity) =>
    foldedIdentityKeys([identity.key]).map((componentKeyNormalized) => ({
      componentKind: identity.kind,
      componentKeyNormalized,
    }))
  );
}

export const SEARCH_IDENTITY_ARM_BIND_WIDTH = countPredicateBindParameters({
  componentKind: "",
  componentKeyNormalized: "",
});

export function usageSearchWherePasses(
  facet: UsageSearchFacet | null,
  identityArmsPerPass: number
): readonly Prisma.AgentComponentSessionUsageWhereInput[] {
  if (!facet?.search) {
    return [{}];
  }
  const perPass = Math.max(1, Math.floor(identityArmsPerPass));
  const arms = searchIdentityArms(facet.nameMatchedIdentities);
  if (arms.length <= perPass) {
    return [usageSearchWhere(facet)];
  }
  const containsArm = searchContainsArm(facet.search);
  const passes: Prisma.AgentComponentSessionUsageWhereInput[] = [containsArm];
  for (let offset = 0; offset < arms.length; offset += perPass) {
    passes.push({
      NOT: containsArm,
      OR: arms.slice(offset, offset + perPass),
    });
  }
  return passes;
}

export async function readOrgInventoryRows(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  organizationId: string,
  facets: Pick<AgentComponentListQuery, "kinds" | "search">
) {
  const rows = await db.agentComponent.findMany({
    where: orgInventoryWhere(organizationId, facets),
    select: ORG_INVENTORY_SELECT,
    orderBy: [{ lastSeenAt: { sort: "desc", nulls: "last" } }, { id: "asc" }],
  });
  warnOnOversizePopulation(
    rows.length,
    OrgPopulationLane.Inventory,
    organizationId
  );
  return rows;
}

export async function readOrgInventoryIds(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  organizationId: string
): Promise<string[]> {
  const rows = await db.agentComponent.findMany({
    where: orgInventoryWhere(organizationId, {}),
    select: { id: true, componentKind: true, componentKey: true },
    orderBy: [{ lastSeenAt: { sort: "desc", nulls: "last" } }, { id: "asc" }],
  });
  warnOnOversizePopulation(
    rows.length,
    OrgPopulationLane.Inventory,
    organizationId
  );
  return rows.map((row) => row.id);
}

export async function loadOrphanUsageRows(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  organizationId: string,
  facets: {
    kinds?: readonly string[];
    search?: string;
    nameMatchedIdentities: { kind: string; key: string }[];
  },
  window: UsageWindow
): Promise<OrphanUsageRow[]> {
  const { kinds, search, nameMatchedIdentities } = facets;
  const baseWhere: Prisma.AgentComponentSessionUsageWhereInput = {
    AND: [usageWithoutLiveInventoryWhere()],
    ...(kinds && kinds.length > 0 ? { componentKind: { in: [...kinds] } } : {}),
    session: {
      artifact: {
        organizationId,
      },
    },
    ...usageWindowWhere(window),
  };

  const passes = usageSearchWherePasses(
    { search, nameMatchedIdentities },
    orArmsPerStatement(
      countPredicateBindParameters(baseWhere),
      SEARCH_IDENTITY_ARM_BIND_WIDTH,
      1
    )
  );
  const groups: OrphanUsageGroup[] = [];
  for (const searchPass of passes) {
    const passGroups = await readOrphanUsageGroups(db, {
      ...baseWhere,
      ...searchPass,
    });
    for (const group of passGroups) {
      groups.push(group);
    }
  }
  warnOnOversizePopulation(
    groups.length,
    OrgPopulationLane.OrphanUsage,
    organizationId
  );
  const orphanDefinitionHashById = await resolveDefinitionHashes(
    db,
    organizationId,
    groups.map((group) => group.definitionVersionId)
  );
  return groups.map((group) => ({
    agentSessionId: group.agentSessionId,
    componentKind: group.componentKind,
    componentKey: group.componentKey,
    harness: group.harness,
    invocationCount: group._sum?.invocationCount ?? 0,
    errorCount: group._sum?.errorCount ?? 0,
    firstInvokedAt: group._min?.firstInvokedAt ?? null,
    lastInvokedAt: group._max?.lastInvokedAt ?? null,
    componentVersionHash: group.componentVersionHash,
    definitionHash: group.definitionVersionId
      ? (orphanDefinitionHashById.get(group.definitionVersionId) ?? null)
      : null,
  }));
}

type OrphanUsageGroup = Awaited<
  ReturnType<typeof readOrphanUsageGroups>
>[number];

function readOrphanUsageGroups(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  where: Prisma.AgentComponentSessionUsageWhereInput
) {
  return db.agentComponentSessionUsage.groupBy({
    by: [
      "componentKind",
      "componentKey",
      "agentSessionId",
      "harness",
      "componentVersionHash",
      "definitionVersionId",
    ],
    where,
    _sum: { invocationCount: true, errorCount: true },
    _min: { firstInvokedAt: true },
    _max: { lastInvokedAt: true },
    orderBy: [
      { _max: { lastInvokedAt: "desc" } },
      { componentKind: "asc" },
      { componentKey: "asc" },
      { agentSessionId: "asc" },
    ],
  });
}

export const OrgPopulationLane = {
  Inventory: "inventory",
  OrphanUsage: "orphan_usage",
} as const;
export type OrgPopulationLane =
  (typeof OrgPopulationLane)[keyof typeof OrgPopulationLane];

const EXPECTED_ROWS_PER_COMPONENT = 20;

export const OVERSIZE_POPULATION_ROWS =
  AGENT_COMPONENT_INVENTORY_CAP * EXPECTED_ROWS_PER_COMPONENT;

function warnOnOversizePopulation(
  rowCount: number,
  lane: OrgPopulationLane,
  organizationId: string
): void {
  if (rowCount < OVERSIZE_POPULATION_ROWS) {
    return;
  }
  log.error("agent_components_org_population_oversize", {
    lane,
    organizationId,
    rowCount,
    threshold: OVERSIZE_POPULATION_ROWS,
  });
}
