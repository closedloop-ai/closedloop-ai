import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { githubFirstAuthPageAppearance } from "../components/appearance";

vi.mock("@clerk/nextjs", () => ({
  SignIn: (props: { appearance?: unknown }) => props,
  SignUp: (props: { appearance?: unknown }) => props,
}));

function forwardedAppearance(component: () => ReactElement): unknown {
  const element = component();
  return (element.props as { appearance?: unknown }).appearance;
}

describe("sign-in / sign-up appearance wiring", () => {
  describe("SignIn", () => {
    it("applies the GitHub-first appearance as the default", async () => {
      const { SignIn } = await import("../components/sign-in");
      expect(forwardedAppearance(SignIn)).toEqual(
        githubFirstAuthPageAppearance
      );
    });
  });

  describe("SignUp", () => {
    it("applies the GitHub-first appearance as the default", async () => {
      const { SignUp } = await import("../components/sign-up");
      expect(forwardedAppearance(SignUp)).toEqual(
        githubFirstAuthPageAppearance
      );
    });
  });
});
