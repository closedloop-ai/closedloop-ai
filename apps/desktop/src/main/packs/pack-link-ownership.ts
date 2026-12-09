import { PLUGIN_CHILD_KINDS_SQL_LIST } from "../database/db-helpers.js";

const TRAILING_SEPARATOR_RE = /\/+$/;

export type PackClaimOrderKey = {
  packId: string;
  installPath: string;
};

export type ChildOwnershipRow = {
  id: string;
  installPath: string | null;
  packId: string | null;
};

export type PackLinkClaim = {
  id: string;
  installPath: string;
};

export type PackInstallRow = {
  packId: string;
  installPath: string;
  uninstalledAt: string | null;
};

export const PACK_LINK_WRITE_CHUNK = 200;

export const PACK_LINK_READ_PAGE = 500;

export function normalizePackRoot(installPath: string): string {
  const trimmed = installPath.replace(TRAILING_SEPARATOR_RE, "");
  return trimmed === "" ? installPath : trimmed;
}

export function comparePackClaimSpecificity(
  a: PackClaimOrderKey,
  b: PackClaimOrderKey
): number {
  const rootA = normalizePackRoot(a.installPath);
  const rootB = normalizePackRoot(b.installPath);
  if (rootA.length !== rootB.length) {
    return rootA.length - rootB.length;
  }
  if (rootA !== rootB) {
    return rootA < rootB ? -1 : 1;
  }
  if (a.packId === b.packId) {
    return 0;
  }
  return a.packId < b.packId ? -1 : 1;
}

export function isBeneathPackRoot(installPath: string, root: string): boolean {
  return installPath === root || installPath.startsWith(`${root}/`);
}

export function resolveChildOwner(
  installPath: string,
  claimOrder: readonly PackClaimOrderKey[]
): string | null {
  let owner: string | null = null;
  for (const pack of claimOrder) {
    if (isBeneathPackRoot(installPath, normalizePackRoot(pack.installPath))) {
      owner = pack.packId;
    }
  }
  return owner;
}

export function groupChildrenByNewOwner(
  children: readonly ChildOwnershipRow[],
  claimOrder: readonly PackClaimOrderKey[]
): Map<string, PackLinkClaim[]> {
  const byOwner = new Map<string, PackLinkClaim[]>();
  for (const child of children) {
    if (child.installPath === null) {
      continue;
    }
    const owner = resolveChildOwner(child.installPath, claimOrder);
    if (owner === null || owner === child.packId) {
      continue;
    }
    const claim: PackLinkClaim = {
      id: child.id,
      installPath: child.installPath,
    };
    const claimed = byOwner.get(owner);
    if (claimed === undefined) {
      byOwner.set(owner, [claim]);
    } else {
      claimed.push(claim);
    }
  }
  return byOwner;
}

export function selectTombstonedPackIdsToClear(
  packs: readonly PackInstallRow[]
): string[] {
  const activePackIds = new Set<string>();
  for (const pack of packs) {
    if (pack.uninstalledAt === null) {
      activePackIds.add(pack.packId);
    }
  }
  const toClear: string[] = [];
  const seen = new Set<string>();
  for (const pack of packs) {
    if (pack.uninstalledAt === null || activePackIds.has(pack.packId)) {
      continue;
    }
    if (seen.has(pack.packId)) {
      continue;
    }
    seen.add(pack.packId);
    toClear.push(pack.packId);
  }
  return toClear;
}

export function buildChildCandidatePageSql(
  hasCursor: boolean,
  limit: number
): string {
  return `SELECT id,
                 install_path AS "installPath",
                 pack_id AS "packId"
            FROM agent_components
           WHERE component_kind IN (${PLUGIN_CHILD_KINDS_SQL_LIST})
             ${hasCursor ? "AND id > $1" : ""}
           ORDER BY id
           LIMIT ${Math.max(1, Math.floor(limit))}`;
}

export function buildPackLinkClaimSql(claimCount: number): string {
  const matches = Array.from({ length: claimCount }, (_, index) => {
    const idParam = index * 2 + 3;
    return `(id = $${idParam} AND install_path = $${idParam + 1})`;
  }).join(" OR ");
  return `UPDATE agent_components
             SET pack_id = $1,
                 last_seen_at = $2
           WHERE component_kind IN (${PLUGIN_CHILD_KINDS_SQL_LIST})
             AND (${matches})
             AND (pack_id IS NULL OR pack_id != $1)`;
}

export function packLinkClaimParams(
  claims: readonly PackLinkClaim[]
): string[] {
  const params: string[] = [];
  for (const claim of claims) {
    params.push(claim.id, claim.installPath);
  }
  return params;
}
