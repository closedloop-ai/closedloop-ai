import {
  SETTINGS_ACTOR_ROLES,
  type SettingsActorRole,
  SettingsActorRoleStatus,
  SettingsActorRoleUnresolvedReason,
  SettingsActorRole as SettingsActorRoleValues,
} from "@repo/api/src/types/settings-actor-role";
import {
  SettingsCommandCapability,
  SettingsCommandDenialCode,
} from "@repo/api/src/types/settings-command";
import { SettingsDomainId } from "@repo/api/src/types/settings-domain";
import { describe, expect, it } from "vitest";
import { authorizeSettingsCommand } from "@/lib/auth/settings-command";

const resolved = (role: SettingsActorRole) =>
  ({ status: SettingsActorRoleStatus.Resolved, role }) as const;

const NOT_A_MEMBER = { status: SettingsActorRoleStatus.NotAMember } as const;

const UNRESOLVED = {
  status: SettingsActorRoleStatus.Unresolved,
  reason: SettingsActorRoleUnresolvedReason.ProviderError,
} as const;

describe("authorizeSettingsCommand — the role list the guard quantifies over", () => {
  it("enumerates every SettingsActorRole", () => {
    expect([...SETTINGS_ACTOR_ROLES].sort()).toEqual(
      Object.values(SettingsActorRoleValues).sort()
    );
  });
});

describe("authorizeSettingsCommand — admin-only domains", () => {
  it("refuses a member the admin rung on Custom Fields", () => {
    expect(
      authorizeSettingsCommand({
        resolution: resolved(SettingsActorRoleValues.Member),
        domain: SettingsDomainId.CustomFields,
        capability: SettingsCommandCapability.Admin,
      })
    ).toEqual({
      allowed: false,
      code: SettingsCommandDenialCode.InsufficientRole,
    });
  });

  it("admits an admin and an owner on the SAME call the member was refused", () => {
    expect(
      authorizeSettingsCommand({
        resolution: resolved(SettingsActorRoleValues.Admin),
        domain: SettingsDomainId.CustomFields,
        capability: SettingsCommandCapability.Admin,
      })
    ).toEqual({ allowed: true, role: SettingsActorRoleValues.Admin });
    expect(
      authorizeSettingsCommand({
        resolution: resolved(SettingsActorRoleValues.Owner),
        domain: SettingsDomainId.CustomFields,
        capability: SettingsCommandCapability.Admin,
      })
    ).toEqual({ allowed: true, role: SettingsActorRoleValues.Owner });
  });

  it("refuses a member EDIT on Custom Fields while admitting it on Tags", () => {
    expect(
      authorizeSettingsCommand({
        resolution: resolved(SettingsActorRoleValues.Member),
        domain: SettingsDomainId.CustomFields,
        capability: SettingsCommandCapability.Edit,
      })
    ).toEqual({
      allowed: false,
      code: SettingsCommandDenialCode.InsufficientRole,
    });
    expect(
      authorizeSettingsCommand({
        resolution: resolved(SettingsActorRoleValues.Member),
        domain: SettingsDomainId.Tags,
        capability: SettingsCommandCapability.Edit,
      })
    ).toEqual({ allowed: true, role: SettingsActorRoleValues.Member });
  });
});

describe("authorizeSettingsCommand — owner-only rung", () => {
  it("refuses an admin the owner rung and admits the owner", () => {
    expect(
      authorizeSettingsCommand({
        resolution: resolved(SettingsActorRoleValues.Admin),
        domain: SettingsDomainId.Organization,
        capability: SettingsCommandCapability.Owner,
      })
    ).toEqual({
      allowed: false,
      code: SettingsCommandDenialCode.InsufficientRole,
    });
    expect(
      authorizeSettingsCommand({
        resolution: resolved(SettingsActorRoleValues.Owner),
        domain: SettingsDomainId.Organization,
        capability: SettingsCommandCapability.Owner,
      })
    ).toEqual({ allowed: true, role: SettingsActorRoleValues.Owner });
  });
});

describe("authorizeSettingsCommand — privileged rungs on a writable domain", () => {
  it("admits the privileged rungs on a domain that IS writable", () => {
    expect(
      authorizeSettingsCommand({
        resolution: resolved(SettingsActorRoleValues.Owner),
        domain: SettingsDomainId.Members,
        capability: SettingsCommandCapability.Owner,
      })
    ).toEqual({ allowed: true, role: SettingsActorRoleValues.Owner });
  });

  it("still reports InsufficientRole where a higher role WOULD succeed", () => {
    expect(
      authorizeSettingsCommand({
        resolution: resolved(SettingsActorRoleValues.Member),
        domain: SettingsDomainId.Members,
        capability: SettingsCommandCapability.Edit,
      })
    ).toEqual({
      allowed: false,
      code: SettingsCommandDenialCode.InsufficientRole,
    });
    expect(
      authorizeSettingsCommand({
        resolution: resolved(SettingsActorRoleValues.Admin),
        domain: SettingsDomainId.Members,
        capability: SettingsCommandCapability.Edit,
      })
    ).toEqual({ allowed: true, role: SettingsActorRoleValues.Admin });
  });
});

describe("authorizeSettingsCommand — removed member and cross-org", () => {
  it("refuses with NotAMember, distinct from a role that merely lacks authority", () => {
    const removed = authorizeSettingsCommand({
      resolution: NOT_A_MEMBER,
      domain: SettingsDomainId.Tags,
      capability: SettingsCommandCapability.Edit,
    });
    expect(removed).toEqual({
      allowed: false,
      code: SettingsCommandDenialCode.NotAMember,
    });
    expect(
      authorizeSettingsCommand({
        resolution: resolved(SettingsActorRoleValues.Member),
        domain: SettingsDomainId.Tags,
        capability: SettingsCommandCapability.Edit,
      }).allowed
    ).toBe(true);
  });

  it("refuses a removed member on EVERY domain and capability", () => {
    for (const domain of Object.values(SettingsDomainId)) {
      for (const capability of Object.values(SettingsCommandCapability)) {
        expect(
          authorizeSettingsCommand({
            resolution: NOT_A_MEMBER,
            domain,
            capability,
          }).allowed
        ).toBe(false);
      }
    }
  });
});

describe("authorizeSettingsCommand — unresolved role", () => {
  it("refuses with RoleUnresolved, never with an authorization verdict", () => {
    const decision = authorizeSettingsCommand({
      resolution: UNRESOLVED,
      domain: SettingsDomainId.Tags,
      capability: SettingsCommandCapability.Edit,
    });
    expect(decision).toEqual({
      allowed: false,
      code: SettingsCommandDenialCode.RoleUnresolved,
    });
    expect(decision).not.toEqual({
      allowed: false,
      code: SettingsCommandDenialCode.InsufficientRole,
    });
    expect(decision).not.toEqual({
      allowed: false,
      code: SettingsCommandDenialCode.NotAMember,
    });
  });

  it("refuses even a capability every role holds, rather than assuming a role", () => {
    expect(
      authorizeSettingsCommand({
        resolution: UNRESOLVED,
        domain: SettingsDomainId.Tags,
        capability: SettingsCommandCapability.Edit,
      }).allowed
    ).toBe(false);
  });

  it("never admits any role/domain/capability combination while unresolved", () => {
    for (const domain of Object.values(SettingsDomainId)) {
      for (const capability of Object.values(SettingsCommandCapability)) {
        expect(
          authorizeSettingsCommand({
            resolution: UNRESOLVED,
            domain,
            capability,
          }).allowed
        ).toBe(false);
      }
    }
  });
});

describe("authorizeSettingsCommand — read is not a command capability", () => {
  it("admits at least one mutation somewhere, so the suite is not vacuously denying", () => {
    const admitted = Object.values(SettingsDomainId).filter(
      (domain) =>
        authorizeSettingsCommand({
          resolution: resolved(SettingsActorRoleValues.Owner),
          domain,
          capability: SettingsCommandCapability.Edit,
        }).allowed
    );
    expect(admitted.length).toBeGreaterThan(0);
  });
});
