import "server-only";

import {
  decodeComponentHashKey,
  decodeFingerprintIdentityKey,
} from "@repo/api/src/types/agent-component-analytics";
import type { Prisma, withDb } from "@repo/database";
import { escapeSqlLikeLiteral } from "@/lib/sql-like";
import { reportAmbiguousUsageFingerprint } from "./detail-identity-telemetry";
import { normalizeSubagentIdentity } from "./subagent-identity";

export async function resolveContentHashIdentity(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  organizationId: string,
  kind: string,
  fingerprint: string
): Promise<ContentHashIdentity | null> {
  const exactVersions = await db.agentComponentVersion.findMany({
    where: {
      organizationId,
      componentKind: kind,
      definitionVersion: { definitionHash: fingerprint },
    },
    select: { componentKey: true, contentHash: true },
    orderBy: [{ componentKey: "asc" }, { contentHash: "asc" }],
  });
  const versions =
    exactVersions.length > 0
      ? exactVersions
      : await db.agentComponentVersion.findMany({
          where: {
            organizationId,
            componentKind: kind,
            contentHash: fingerprint,
          },
          select: { componentKey: true, contentHash: true },
          orderBy: [{ componentKey: "asc" }, { contentHash: "asc" }],
        });
  if (versions.length === 0) {
    return null;
  }
  const contentHashes = Array.from(new Set(versions.map((v) => v.contentHash)));
  const keys = Array.from(
    new Set(versions.map((v) => (v.componentKey ?? "").toLowerCase().trim()))
  );
  return { key: keys[0], keys, contentHashes };
}

export type ContentHashIdentity = {
  key: string;
  keys: string[];
  contentHashes: string[];
};

export type UsageContentScope = {
  fingerprint: string;
  contentHashes: string[];
};

export function usageContentScopeWhere(
  contentScope: UsageContentScope | null
): Prisma.AgentComponentSessionUsageWhereInput | undefined {
  if (!contentScope) {
    return;
  }
  return {
    OR: [
      { componentVersionHash: { in: contentScope.contentHashes } },
      { definitionVersion: { definitionHash: contentScope.fingerprint } },
    ],
  };
}

export type DetailIdentityScope = {
  key: string;
  keys: string[];
  inventoryWhere: Prisma.AgentComponentWhereInput;
  usageContentScope: UsageContentScope | null;
  orphanOnly: boolean;
};

export function nameLevelInventoryWhere(
  key: string
): Prisma.AgentComponentWhereInput {
  const literal = escapeSqlLikeLiteral(key);
  return {
    OR: [
      { componentKey: { equals: literal, mode: "insensitive" as const } },
      { componentKey: null, name: { equals: literal, mode: "insensitive" } },
    ],
  };
}

export async function resolveDetailIdentityScope(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  organizationId: string,
  kind: string,
  fingerprint: string | null,
  legacyKey: string | null
): Promise<DetailIdentityScope> {
  if (!fingerprint) {
    return nameLevelDetailScope(legacyKey ?? "");
  }
  if (legacyKey) {
    const compound = await compoundLegacyNameScope(
      db,
      organizationId,
      kind,
      fingerprint,
      legacyKey
    );
    if (compound) {
      return compound;
    }
  }
  const hashIdentity = await resolveContentHashIdentity(
    db,
    organizationId,
    kind,
    fingerprint
  );
  if (!hashIdentity) {
    return resolveUnversionedFingerprintScope(
      db,
      organizationId,
      kind,
      fingerprint,
      legacyKey
    );
  }
  return {
    key: hashIdentity.key,
    keys: hashIdentity.keys,
    inventoryWhere: { contentHash: { in: hashIdentity.contentHashes } },
    usageContentScope: {
      fingerprint,
      contentHashes: hashIdentity.contentHashes,
    },
    orphanOnly: false,
  };
}

async function compoundLegacyNameScope(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  organizationId: string,
  kind: string,
  fingerprint: string,
  legacyKey: string
): Promise<DetailIdentityScope | null> {
  const compound = `${legacyKey}@${fingerprint}`;
  const row = await db.agentComponent.findFirst({
    where: {
      organizationId,
      componentKind: kind,
      uninstalledAt: null,
      ...nameLevelInventoryWhere(compound),
    },
    select: { id: true },
  });
  return row ? nameLevelDetailScope(compound) : null;
}

function nameLevelDetailScope(key: string): DetailIdentityScope {
  return {
    key,
    keys: key ? [key] : [],
    inventoryWhere: nameLevelInventoryWhere(key),
    usageContentScope: null,
    orphanOnly: false,
  };
}

async function resolveUnversionedFingerprintScope(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  organizationId: string,
  kind: string,
  fingerprint: string,
  legacyKey: string | null
): Promise<DetailIdentityScope> {
  const inventoryIdentity = await resolveInventoryContentIdentity(
    db,
    organizationId,
    kind,
    fingerprint
  );
  if (inventoryIdentity) {
    return {
      key: inventoryIdentity.key,
      keys: inventoryIdentity.keys,
      inventoryWhere: {
        contentHash: { in: inventoryIdentity.contentHashes },
      },
      usageContentScope: {
        fingerprint,
        contentHashes: inventoryIdentity.contentHashes,
      },
      orphanOnly: false,
    };
  }
  const nameRow = await db.agentComponent.findFirst({
    where: {
      organizationId,
      componentKind: kind,
      uninstalledAt: null,
      ...nameLevelInventoryWhere(fingerprint),
    },
    select: { id: true },
  });
  if (nameRow) {
    return nameLevelDetailScope(fingerprint);
  }
  const usageIdentity = await resolveUsageContentIdentity(
    db,
    organizationId,
    kind,
    fingerprint
  );
  const resolvedName =
    usageIdentity.key ??
    qualifiedNameFallback(legacyKey, usageIdentity.families);
  if (resolvedName) {
    return nameLevelDetailScope(resolvedName);
  }
  if (usageIdentity.families.length > 1) {
    reportAmbiguousUsageFingerprint(organizationId, kind, {
      fingerprint,
      matchedKeyCount: usageIdentity.families.length,
    });
  }
  return {
    key: "",
    keys: [],
    inventoryWhere: {},
    usageContentScope: { fingerprint, contentHashes: [fingerprint] },
    orphanOnly: true,
  };
}

function qualifiedNameFallback(
  legacyKey: string | null,
  families: readonly string[]
): string | null {
  if (!legacyKey) {
    return null;
  }
  if (families.length === 0) {
    return legacyKey;
  }
  const normalized = legacyKey.toLowerCase().trim();
  return families.find((family) => family === normalized) ?? null;
}

type UsageContentIdentity = {
  key: string | null;
  families: string[];
};

async function resolveUsageContentIdentity(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  organizationId: string,
  kind: string,
  fingerprint: string
): Promise<UsageContentIdentity> {
  const [carried, linked] = await Promise.all([
    db.agentComponentSessionUsage.groupBy({
      by: ["componentKeyNormalized"],
      where: {
        componentKind: kind,
        session: { artifact: { organizationId } },
        componentVersionHash: fingerprint,
      },
    }),
    db.agentComponentSessionUsage.groupBy({
      by: ["componentKeyNormalized"],
      where: {
        componentKind: kind,
        session: { artifact: { organizationId } },
        definitionVersion: { organizationId, definitionHash: fingerprint },
      },
    }),
  ]);
  const families = foldUsageFamilies(kind, [...carried, ...linked]);
  return { key: families.length === 1 ? families[0] : null, families };
}

function foldUsageFamilies(
  kind: string,
  groups: readonly { componentKeyNormalized: string }[]
): string[] {
  return Array.from(
    new Set(
      groups
        .map(
          (g) =>
            normalizeSubagentIdentity(kind, g.componentKeyNormalized, null)
              .key ?? ""
        )
        .map((k) => k.trim().toLowerCase())
        .filter((k) => k.length > 0)
    )
  );
}

export async function resolveInventoryContentIdentity(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  organizationId: string,
  kind: string,
  fingerprint: string
): Promise<ContentHashIdentity | null> {
  const rows = await db.agentComponent.findMany({
    where: {
      organizationId,
      componentKind: kind,
      uninstalledAt: null,
      contentHash: fingerprint,
    },
    select: { componentKey: true, contentHash: true, name: true },
    orderBy: [{ componentKey: "asc" }, { id: "asc" }],
  });
  if (rows.length === 0) {
    return null;
  }
  const contentHashes = Array.from(
    new Set(
      rows.map((r) => r.contentHash).filter((h): h is string => h != null)
    )
  );
  const keys = Array.from(
    new Set(
      rows.map((r) => (r.componentKey ?? r.name ?? "").toLowerCase().trim())
    )
  ).filter((k) => k.length > 0);
  return { key: keys[0] ?? "", keys, contentHashes };
}

export function decodeDetailRouteKey(slug: string): {
  kind: string;
  fingerprint: string | null;
  key: string | null;
} | null {
  const qualified = decodeFingerprintIdentityKey(slug);
  if (qualified) {
    return qualified;
  }
  return decodeComponentHashKey(slug);
}
