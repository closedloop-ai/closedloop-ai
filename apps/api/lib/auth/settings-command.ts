import "server-only";

import type { ApiResult } from "@repo/api/src/types/common";
import {
  SETTINGS_ACTOR_ROLES,
  SettingsActorRoleStatus,
} from "@repo/api/src/types/settings-actor-role";
import type {
  AuthorizeSettingsCommandInput,
  SettingsCommandCapability,
  SettingsCommandDecision,
} from "@repo/api/src/types/settings-command";
import { SettingsCommandDenialCode } from "@repo/api/src/types/settings-command";
import type { SettingsDomainId } from "@repo/api/src/types/settings-domain";
import { resolveSettingsDomainGrants } from "@repo/api/src/types/settings-domain";
import type { NextResponse } from "next/server";
import { readSettingsActorRole } from "@/app/settings/view-model/settings-actor-role-service";
import {
  OrgAdminDenialReason,
  roleUnresolvedResponse,
} from "@/lib/auth/org-admin-denial";
import { forbiddenResponse } from "@/lib/route-utils";

export type SettingsCommandGateInput = {
  clerkOrgId: string;
  clerkUserId: string;
  domain: SettingsDomainId;
  capability: SettingsCommandCapability;
};

export function authorizeSettingsCommand(
  input: AuthorizeSettingsCommandInput
): SettingsCommandDecision {
  const { resolution } = input;

  if (resolution.status === SettingsActorRoleStatus.Unresolved) {
    return { allowed: false, code: SettingsCommandDenialCode.RoleUnresolved };
  }
  if (resolution.status === SettingsActorRoleStatus.NotAMember) {
    return { allowed: false, code: SettingsCommandDenialCode.NotAMember };
  }
  if (!isDomainMutableByAnyRole(input.domain)) {
    return { allowed: false, code: SettingsCommandDenialCode.DomainReadOnly };
  }

  const grants = resolveSettingsDomainGrants(input.domain, resolution.role);
  if (grants[input.capability]) {
    return { allowed: true, role: resolution.role };
  }

  return {
    allowed: false,
    code: isCapabilityReachableByAnyRole(input.domain, input.capability)
      ? SettingsCommandDenialCode.InsufficientRole
      : SettingsCommandDenialCode.DomainReadOnly,
  };
}

export async function getSettingsCommandDecision(
  input: SettingsCommandGateInput
): Promise<SettingsCommandDecision> {
  const { resolution } = await readSettingsActorRole({
    clerkOrgId: input.clerkOrgId,
    clerkUserId: input.clerkUserId,
  });
  return authorizeSettingsCommand({
    resolution,
    domain: input.domain,
    capability: input.capability,
  });
}

export async function requireSettingsCommand(
  input: SettingsCommandGateInput
): Promise<NextResponse<ApiResult<never>> | null> {
  const decision = await getSettingsCommandDecision(input);
  return decision.allowed ? null : settingsCommandDenialResponse(decision.code);
}

export function settingsCommandDenialResponse(
  code: SettingsCommandDenialCode
): NextResponse<ApiResult<never>> {
  return SETTINGS_COMMAND_DENIAL_RESPONSES[code]();
}

export function settingsCommandDenialReason(
  code: SettingsCommandDenialCode
): OrgAdminDenialReason {
  return SETTINGS_COMMAND_DENIAL_REASONS[code];
}

function isDomainMutableByAnyRole(domain: SettingsDomainId): boolean {
  return SETTINGS_ACTOR_ROLES.some(
    (role) => resolveSettingsDomainGrants(domain, role).edit
  );
}

function isCapabilityReachableByAnyRole(
  domain: SettingsDomainId,
  capability: SettingsCommandCapability
): boolean {
  return SETTINGS_ACTOR_ROLES.some(
    (role) => resolveSettingsDomainGrants(domain, role)[capability]
  );
}

const SETTINGS_COMMAND_DENIAL_RESPONSES: Record<
  SettingsCommandDenialCode,
  () => NextResponse<ApiResult<never>>
> = {
  [SettingsCommandDenialCode.RoleUnresolved]: roleUnresolvedResponse,
  [SettingsCommandDenialCode.NotAMember]: () => forbiddenResponse(),
  [SettingsCommandDenialCode.InsufficientRole]: () => forbiddenResponse(),
  [SettingsCommandDenialCode.DomainReadOnly]: () => forbiddenResponse(),
};

const SETTINGS_COMMAND_DENIAL_REASONS: Record<
  SettingsCommandDenialCode,
  OrgAdminDenialReason
> = {
  [SettingsCommandDenialCode.RoleUnresolved]:
    OrgAdminDenialReason.ProviderError,
  [SettingsCommandDenialCode.NotAMember]: OrgAdminDenialReason.NotAdmin,
  [SettingsCommandDenialCode.InsufficientRole]: OrgAdminDenialReason.NotAdmin,
  [SettingsCommandDenialCode.DomainReadOnly]: OrgAdminDenialReason.NotAdmin,
};
