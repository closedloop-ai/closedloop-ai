import type {
  SettingsActorRole,
  SettingsActorRoleResolution,
} from "./settings-actor-role.ts";
import { SettingsActorRoleStatus } from "./settings-actor-role.ts";
import type {
  SettingsDomainFailureReason,
  SettingsDomainGrants,
  SettingsDomainId,
} from "./settings-domain.ts";
import {
  NO_SETTINGS_DOMAIN_GRANTS,
  resolveSettingsDomainGrants,
  SETTINGS_PANEL_DOMAIN,
  SettingsDomainFailureReason as SettingsDomainFailureReasonValues,
  SettingsDomainStatus,
} from "./settings-domain.ts";
import type {
  SettingsActorCapabilities,
  SettingsPanelCapability,
  SettingsPanelId,
} from "./settings-panel.ts";
import {
  SETTINGS_PANEL_IDS,
  SettingsActorCapabilityStatus,
  SettingsPanelCapability as SettingsPanelCapabilityValues,
} from "./settings-panel.ts";

export type SettingsActorProjection = SettingsActorRoleResolution & {
  staleSessionRole: boolean;
};

export type SettingsDomainAccess =
  | {
      status:
        | typeof SettingsDomainStatus.Ready
        | typeof SettingsDomainStatus.Forbidden
        | typeof SettingsDomainStatus.Unavailable;
      grants: SettingsDomainGrants;
    }
  | {
      status: typeof SettingsDomainStatus.Error;
      grants: SettingsDomainGrants;
      reason: SettingsDomainFailureReason;
    };

export const SettingsViewModelStatus = {
  Ready: "ready",
  Partial: "partial",
  Error: "error",
} as const;

export type SettingsViewModelStatus =
  (typeof SettingsViewModelStatus)[keyof typeof SettingsViewModelStatus];

export type SettingsViewModel = {
  status: SettingsViewModelStatus;
  actor: SettingsActorProjection;
  capabilities: SettingsActorCapabilities;
  domains: Record<SettingsDomainId, SettingsDomainAccess>;
};

export type SettingsViewModelInput = {
  resolution: SettingsActorRoleResolution;
  staleSessionRole: boolean;
  unreadableDomains?: readonly SettingsDomainId[];
  unavailableDomains?: readonly SettingsDomainId[];
};

const SETTINGS_DOMAIN_IDS: readonly SettingsDomainId[] = SETTINGS_PANEL_IDS.map(
  (panelId) => SETTINGS_PANEL_DOMAIN[panelId]
);

function accessForResolvedRole(
  domain: SettingsDomainId,
  role: SettingsActorRole,
  unreadable: ReadonlySet<SettingsDomainId>,
  unavailable: ReadonlySet<SettingsDomainId>
): SettingsDomainAccess {
  const grants = resolveSettingsDomainGrants(domain, role);

  if (unavailable.has(domain)) {
    return { status: SettingsDomainStatus.Unavailable, grants };
  }
  if (unreadable.has(domain)) {
    return {
      status: SettingsDomainStatus.Error,
      grants: NO_SETTINGS_DOMAIN_GRANTS,
      reason: SettingsDomainFailureReasonValues.UpstreamUnavailable,
    };
  }
  return grants.read
    ? { status: SettingsDomainStatus.Ready, grants }
    : { status: SettingsDomainStatus.Forbidden, grants };
}

function failedAccess(
  reason: SettingsDomainFailureReason
): SettingsDomainAccess {
  return {
    status: SettingsDomainStatus.Error,
    grants: NO_SETTINGS_DOMAIN_GRANTS,
    reason,
  };
}

function accessForUnresolvableActor(
  resolution: Exclude<
    SettingsActorRoleResolution,
    { status: typeof SettingsActorRoleStatus.Resolved }
  >
): SettingsDomainAccess {
  if (resolution.status === SettingsActorRoleStatus.NotAMember) {
    return {
      status: SettingsDomainStatus.Forbidden,
      grants: NO_SETTINGS_DOMAIN_GRANTS,
    };
  }
  return failedAccess(SettingsDomainFailureReasonValues.RoleUnresolved);
}

const DOMAIN_GRANT_CAPABILITY: Record<
  keyof SettingsDomainGrants,
  SettingsPanelCapability
> = {
  read: SettingsPanelCapabilityValues.Read,
  edit: SettingsPanelCapabilityValues.Edit,
  admin: SettingsPanelCapabilityValues.Admin,
  owner: SettingsPanelCapabilityValues.Owner,
};

const DOMAIN_GRANT_ORDER = Object.keys(
  DOMAIN_GRANT_CAPABILITY
) as (keyof SettingsDomainGrants)[];

function projectCapabilities(
  domains: Record<SettingsDomainId, SettingsDomainAccess>,
  resolution: SettingsActorRoleResolution
): SettingsActorCapabilities {
  if (resolution.status === SettingsActorRoleStatus.Unresolved) {
    return { status: SettingsActorCapabilityStatus.Error };
  }

  const grants: Partial<
    Record<SettingsPanelId, readonly SettingsPanelCapability[]>
  > = {};
  const unreadable: SettingsPanelId[] = [];

  for (const panelId of SETTINGS_PANEL_IDS) {
    const access = domains[SETTINGS_PANEL_DOMAIN[panelId]];
    if (access.status === SettingsDomainStatus.Error) {
      unreadable.push(panelId);
      continue;
    }
    const held = DOMAIN_GRANT_ORDER.filter((grant) => access.grants[grant]).map(
      (grant) => DOMAIN_GRANT_CAPABILITY[grant]
    );
    if (held.length > 0) {
      grants[panelId] = held;
    }
  }

  return {
    status: SettingsActorCapabilityStatus.Ready,
    grants,
    ...(unreadable.length > 0 ? { unreadable } : {}),
  };
}

export function projectSettingsViewModel(
  input: SettingsViewModelInput
): SettingsViewModel {
  const unreadable = new Set(input.unreadableDomains ?? []);
  const unavailable = new Set(input.unavailableDomains ?? []);
  const domains = {} as Record<SettingsDomainId, SettingsDomainAccess>;

  for (const domain of SETTINGS_DOMAIN_IDS) {
    domains[domain] =
      input.resolution.status === SettingsActorRoleStatus.Resolved
        ? accessForResolvedRole(
            domain,
            input.resolution.role,
            unreadable,
            unavailable
          )
        : accessForUnresolvableActor(input.resolution);
  }

  return {
    status: resolveViewModelStatus(input.resolution, domains),
    actor: { ...input.resolution, staleSessionRole: input.staleSessionRole },
    capabilities: projectCapabilities(domains, input.resolution),
    domains,
  };
}

function resolveViewModelStatus(
  resolution: SettingsActorRoleResolution,
  domains: Record<SettingsDomainId, SettingsDomainAccess>
): SettingsViewModelStatus {
  if (resolution.status === SettingsActorRoleStatus.Unresolved) {
    return SettingsViewModelStatus.Error;
  }
  const anyFailed = SETTINGS_DOMAIN_IDS.some(
    (domain) => domains[domain].status === SettingsDomainStatus.Error
  );
  return anyFailed
    ? SettingsViewModelStatus.Partial
    : SettingsViewModelStatus.Ready;
}
