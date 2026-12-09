import { DesktopSignInMethod } from "@repo/api/src/types/desktop-authorize-url";
import { describe, expect, it } from "vitest";
import { signInMethodForAuthMethod } from "../sign-in-method-for-auth-method";

describe("signInMethodForAuthMethod", () => {
  it("maps each social method to its own wire value", () => {
    expect(signInMethodForAuthMethod("github")).toBe(
      DesktopSignInMethod.GitHub
    );
    expect(signInMethodForAuthMethod("google")).toBe(
      DesktopSignInMethod.Google
    );
  });

  it("sends the explicit email value — never the absent hint, which means GitHub", () => {
    expect(signInMethodForAuthMethod("email")).toBe(DesktopSignInMethod.Email);
  });
});
