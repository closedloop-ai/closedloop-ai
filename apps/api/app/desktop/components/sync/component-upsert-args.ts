import {
  CLOUD_AUTHORED_METADATA_KEY,
  credentialFreeSourceUrl,
} from "@/app/agent-components/identity";
import type {
  StoredComponentIdentity,
  SyncedComponent,
} from "./component-identity-lookup";

export function parseDateField(value: string | null | undefined): Date | null {
  return value ? new Date(value) : null;
}

function parseUpdateDateField(
  value: string | null | undefined
): Date | null | undefined {
  if (value === undefined) {
    return undefined;
  }
  return value ? new Date(value) : null;
}

function buildUpsertCreate(
  component: SyncedComponent,
  organizationId: string,
  computeTargetId: string,
  stored: StoredComponentIdentity,
  contentHash: string | null
) {
  return {
    organizationId,
    computeTargetId,

    componentKind: stored.componentKind,
    externalComponentId: stored.externalComponentId,
    harness: component.harness ?? null,
    name: component.name ?? null,
    componentKey: stored.componentKey,
    version: component.version ?? null,
    description: component.description ?? null,
    sourceUrl: credentialFreeSourceUrl(component.sourceUrl),
    installPath: component.installPath ?? null,
    packId: component.packId ?? null,
    scope: component.scope ?? null,
    projectPath: component.projectPath ?? null,
    metadata: toPersistedSyncMetadata(component.metadata),

    // describes. ISS-10183: the hash is the key its version row is stored
    // under, so the `(kind, key, contentHash)` join to that row still matches.
    content: component.content ?? null,
    contentHash,

    resolvedState: component.resolvedState ?? "unresolved",
    ...buildVariantsTruncationWrite(component),
    firstSeenAt: parseDateField(component.firstSeenAt),
    lastSeenAt: parseDateField(component.lastSeenAt),
    uninstalledAt: parseDateField(component.uninstalledAt),
  };
}

function buildUpsertUpdate(
  component: SyncedComponent,
  stored: StoredComponentIdentity,
  contentHash: string | null
) {
  const lastSeenAt = parseDateField(component.lastSeenAt);
  return {
    harness: component.harness ?? null,
    name: component.name ?? null,

    componentKey: stored.componentKey,
    version: component.version ?? null,
    description: component.description ?? null,
    sourceUrl: credentialFreeSourceUrl(component.sourceUrl),
    installPath: component.installPath ?? null,
    packId: component.packId ?? null,
    scope: component.scope ?? null,
    projectPath: component.projectPath ?? null,
    metadata: toPersistedSyncMetadata(component.metadata),
    content: component.content ?? null,
    contentHash,

    resolvedState: component.resolvedState ?? undefined,
    ...buildVariantsTruncationWrite(component),
    lastSeenAt: lastSeenAt ?? undefined,

    uninstalledAt: parseUpdateDateField(component.uninstalledAt),
  };
}

export function mapSyncedComponentToUpsert(
  component: SyncedComponent,
  organizationId: string,
  computeTargetId: string,
  stored: StoredComponentIdentity,
  contentHash: string | null
) {
  return {
    where: {
      computeTargetId_componentKind_externalComponentId: {
        computeTargetId,
        componentKind: stored.componentKind,
        externalComponentId: stored.externalComponentId,
      },
    },
    create: buildUpsertCreate(
      component,
      organizationId,
      computeTargetId,
      stored,
      contentHash
    ),
    update: buildUpsertUpdate(component, stored, contentHash),
  };
}

function buildVariantsTruncationWrite(component: SyncedComponent): {
  variantsTruncated?: boolean;
  variantsTruncatedReason?: string | null;
} {
  if (component.variantsTruncated === undefined) {
    return {};
  }
  if (component.variantsTruncated) {
    return {
      variantsTruncated: true,
      variantsTruncatedReason: component.variantsTruncatedReason ?? null,
    };
  }
  return { variantsTruncated: false, variantsTruncatedReason: null };
}

function toPersistedSyncMetadata(metadata: SyncedComponent["metadata"]) {
  if (metadata == null) {
    return;
  }
  const { [CLOUD_AUTHORED_METADATA_KEY]: _clientClaim, ...rest } = metadata;
  return rest;
}
