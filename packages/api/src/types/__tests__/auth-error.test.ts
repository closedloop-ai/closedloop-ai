import { describe, expect, it } from "vitest";
import { AuthErrorCode, isSessionAuthErrorCode } from "../auth-error.js";

describe("isSessionAuthErrorCode", () => {
  it("treats a genuine org denial as a session failure", () => {
    expect(isSessionAuthErrorCode(AuthErrorCode.OrgForbidden)).toBe(true);
  });

  it("does NOT treat an unverifiable org as a session failure", () => {
    expect(isSessionAuthErrorCode(AuthErrorCode.OrgUnverifiable)).toBe(false);
  });

  it("does not recognize an unknown or absent code", () => {
    expect(isSessionAuthErrorCode("some_other_code")).toBe(false);
    expect(isSessionAuthErrorCode(undefined)).toBe(false);
  });
});
