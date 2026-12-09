export const OrgScopeOutcome = {
  Owned: "owned",
  NotOwned: "not_owned",
} as const;
export type OrgScopeOutcome =
  (typeof OrgScopeOutcome)[keyof typeof OrgScopeOutcome];

export type OrgScopeResult<T> =
  | { outcome: typeof OrgScopeOutcome.Owned; value: T }
  | { outcome: typeof OrgScopeOutcome.NotOwned };

function owned<T>(value: T): OrgScopeResult<T> {
  return { outcome: OrgScopeOutcome.Owned, value };
}

function notOwned<T>(): OrgScopeResult<T> {
  return { outcome: OrgScopeOutcome.NotOwned };
}

export function resolveOrgScope<T extends { organizationId: string }>(
  authOrganizationId: string,
  resource: T | null | undefined
): OrgScopeResult<T> {
  if (resource === null || resource === undefined) {
    return notOwned();
  }
  if (resource.organizationId !== authOrganizationId) {
    return notOwned();
  }
  return owned(resource);
}

export function resolveOrgScopeVia<T>(
  authOrganizationId: string,
  ancestor: { organizationId: string } | null | undefined,
  child: T | null | undefined
): OrgScopeResult<T> {
  if (child === null || child === undefined) {
    return notOwned();
  }
  const ancestorOrganizationId = ancestor?.organizationId;
  if (
    ancestorOrganizationId === null ||
    ancestorOrganizationId === undefined ||
    ancestorOrganizationId !== authOrganizationId
  ) {
    return notOwned();
  }
  return owned(child);
}

export function isOrgScopeOwned<T>(
  result: OrgScopeResult<T>
): result is { outcome: typeof OrgScopeOutcome.Owned; value: T } {
  return result.outcome === OrgScopeOutcome.Owned;
}
