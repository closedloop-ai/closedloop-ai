import "server-only";

import type { ComponentSourceProvenance } from "@repo/api/src/types/component-source";
import {
  SYNCED_COMPONENT_VARIANTS_MAX,
  SyncedComponentVariantsTruncatedReason,
} from "@repo/api/src/types/synced-component-content";
import type { withDb } from "@repo/database";
import {
  type ComponentVersionHistory,
  getVersionsForComponent,
} from "../../definition-registry/service";

export const MAX_COMPONENT_VERSION_ROWS = 20;

export function loadComponentVersionHistory(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  organizationId: string,
  kind: string,
  keys: readonly string[],
  currentHash: string | null,
  provenance: ComponentSourceProvenance
): Promise<ComponentVersionHistory> {
  return getVersionsForComponent(
    db,
    organizationId,
    kind,
    keys,
    currentHash,
    MAX_COMPONENT_VERSION_ROWS,
    provenance
  );
}

export function emitVersionsTruncated(
  history: ComponentVersionHistory,
  inventoryRows: readonly DeviceTruncationRow[],
  scopedKeys: readonly string[]
): { versionsTruncated?: true } {
  if (history.truncated) {
    return { versionsTruncated: true };
  }
  const countedFamilies = new Set(
    scopedKeys.map((scopedKey) => scopedKey.toLowerCase().trim())
  );
  const deviceTruncated = inventoryRows.some(
    (row) => provesDeviceHeldMore(row) && isCountedFamily(row, countedFamilies)
  );
  const storedFitsOneSync =
    history.versions.length <= MAX_REVISIONS_PER_FAMILY_PER_SYNC;
  return deviceTruncated && storedFitsOneSync
    ? { versionsTruncated: true }
    : {};
}

const MAX_REVISIONS_PER_FAMILY_PER_SYNC = SYNCED_COMPONENT_VARIANTS_MAX + 1;

type DeviceTruncationRow = {
  variantsTruncated: boolean;
  variantsTruncatedReason: string | null;
  componentKey: string | null;
  name: string | null;
};

export function resolveVersionScopeKeys(
  keys: readonly string[],
  primaryKey: string
): readonly string[] {
  return keys.length > 0 ? keys : [primaryKey];
}

function isCountedFamily(
  row: DeviceTruncationRow,
  countedFamilies: ReadonlySet<string>
): boolean {
  const rowKey = (row.componentKey ?? row.name ?? "").toLowerCase().trim();
  return rowKey.length > 0 && countedFamilies.has(rowKey);
}

function provesDeviceHeldMore(row: DeviceTruncationRow): boolean {
  return (
    row.variantsTruncated &&
    row.variantsTruncatedReason ===
      SyncedComponentVariantsTruncatedReason.FamilyCap
  );
}
