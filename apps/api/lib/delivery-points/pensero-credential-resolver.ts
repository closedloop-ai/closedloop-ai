import "server-only";

import { withDb } from "@repo/database";
import {
  type PenseroResolvedCredential,
  resolvePenseroCredential,
} from "@repo/pensero/credential";
import type { PenseroRequestCredential } from "@repo/pensero/delivery-client";
import { keys } from "@repo/pensero/keys";
import { decryptSecret, KmsSecretPurpose } from "@/lib/crypto/kms-secret";

export type PenseroConfiguredOrganization = {
  readonly organizationId: string;
  readonly teamIdentifiers: readonly string[];
};

export async function listPenseroConfiguredOrganizations(): Promise<
  PenseroConfiguredOrganization[]
> {
  const rows = await withDb((db) =>
    db.penseroIntegration.findMany({
      select: { organizationId: true, teamIdentifiers: true },
      orderBy: { organizationId: "asc" },
    })
  );
  const sweptAt = await readLastSweptAtByOrganization(
    rows.map((row) => row.organizationId)
  );
  return rows
    .map((row) => ({
      organizationId: row.organizationId,
      teamIdentifiers: row.teamIdentifiers,
    }))
    .sort(
      (left, right) =>
        lastSweptRank(sweptAt, left.organizationId) -
          lastSweptRank(sweptAt, right.organizationId) ||
        left.organizationId.localeCompare(right.organizationId)
    );
}

async function readLastSweptAtByOrganization(
  organizationIds: readonly string[]
): Promise<Map<string, number>> {
  if (organizationIds.length === 0) {
    return new Map();
  }
  const rows = await withDb((db) =>
    db.penseroBackfillCursor.findMany({
      where: { organizationId: { in: [...organizationIds] } },
      select: { organizationId: true, updatedAt: true },
    })
  );
  return new Map(
    rows.map((row) => [row.organizationId, row.updatedAt.getTime()])
  );
}

function lastSweptRank(
  sweptAt: ReadonlyMap<string, number>,
  organizationId: string
): number {
  return sweptAt.get(organizationId) ?? Number.NEGATIVE_INFINITY;
}

export async function withOrgPenseroCredential<T>(
  organizationId: string,
  use: (credential: PenseroRequestCredential) => Promise<T>
): Promise<T | null> {
  const resolved = await resolveOrgPenseroCredential(organizationId);
  if (!resolved) {
    return null;
  }
  return await use({
    token: resolved.token,
    baseUrl: resolved.baseUrl,
    baseUrlSource: resolved.baseUrlSource,
  });
}

async function resolveOrgPenseroCredential(
  organizationId: string
): Promise<PenseroResolvedCredential | null> {
  const row = await withDb((db) =>
    db.penseroIntegration.findUnique({
      where: { organizationId },
      select: { apiTokenEncrypted: true, baseUrl: true },
    })
  );
  if (!row) {
    return null;
  }

  const token = await decryptSecret(
    row.apiTokenEncrypted,
    KmsSecretPurpose.PenseroApiToken
  );
  const config = keys();
  return resolvePenseroCredential({
    organization: { token, baseUrl: row.baseUrl },
    env: {
      token: config.PENSERO_API_TOKEN,
      baseUrl: config.PENSERO_API_BASE_URL,
    },
  });
}
