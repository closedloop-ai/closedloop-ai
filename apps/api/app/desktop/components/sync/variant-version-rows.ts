import type { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { inferComponentFormat } from "@repo/api/src/types/agent-component-properties";
import { countProjected, projectIndexKey } from "@/lib/index-key-projection";
import type {
  StoredComponentIdentity,
  SyncedComponent,
} from "./component-identity-lookup";
import { parseDateField } from "./component-upsert-args";
import type { VariantDefinitionRow } from "./variant-definition-version-link";
import type { VersionContentHashResolver } from "./version-content-hash-lookup";

export type VariantVersionRow = VariantDefinitionRow & {
  usageScopeHash: string | null;
};

export function buildVariantVersionRows(
  component: SyncedComponent,
  organizationId: string,
  stored: StoredComponentIdentity,
  contentHashFor: VersionContentHashResolver
): { rows: VariantVersionRow[]; projectedCount: number } {
  const variants = component.variants;
  if (!variants || variants.length === 0) {
    return { rows: [], projectedCount: 0 };
  }
  const componentKey = stored.componentKey ?? stored.externalComponentId;
  const fallbackFormat = inferComponentFormat(
    component.componentKind,
    component.installPath
  );
  const rows: VariantVersionRow[] = [];
  let projectedCount = 0;
  for (const variant of variants) {
    if (variant.contentHash === component.contentHash) {
      continue;
    }
    const observedAt =
      parseDateField(variant.lastSeenAt) ??
      parseDateField(component.lastSeenAt);
    // ISS-10183: resolved against the stored rows, so a legacy raw hash is
    // re-observed on its row and not duplicated beside it.
    const variantContentHash = contentHashFor(variant.contentHash);
    projectedCount += countProjected(variantContentHash);
    rows.push({
      organizationId,
      componentKind: stored.componentKind,
      componentKey,
      source: "",
      contentHash: variantContentHash.value,
      content: variant.content,
      usageScopeHash: variant.usageScopeHash ?? null,
      format: variant.format || fallbackFormat,
      firstSeenAt: parseDateField(variant.firstSeenAt) ?? observedAt,
      lastSeenAt: observedAt,
      fingerprintKind: component.componentKind as AgentComponentKind,
      definitionKind: projectIndexKey(component.componentKind)
        .value as AgentComponentKind,
    });
  }
  return { rows, projectedCount };
}
