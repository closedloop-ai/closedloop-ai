import { describe, expect, it } from "vitest";
import { isOrgAdminRole, OrgAdminRole } from "../org-admin-role";

describe("OrgAdminRole", () => {
  it("carries exactly the two privileged Clerk roles", () => {
    expect(Object.values(OrgAdminRole)).toEqual(["org:admin", "org:owner"]);
  });

  it.each([OrgAdminRole.Admin, OrgAdminRole.Owner])(
    "grants admin access to %s",
    (role) => {
      expect(isOrgAdminRole(role)).toBe(true);
    }
  );

  it.each(["org:member", "org:billing", "admin", "owner", ""])(
    "denies admin access to %s",
    (role) => {
      expect(isOrgAdminRole(role)).toBe(false);
    }
  );
});
