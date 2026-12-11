import { WEB_CANONICAL_LANDING_HREF } from "@repo/app/shared/lib/primary-nav-destinations";
import { beforeEach, describe, expect, it, vi } from "vitest";
import OnboardingPage from "../page";

const { redirectMock } = vi.hoisted(() => ({
  redirectMock: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: redirectMock,
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe("/onboarding (ISS-11143)", () => {
  it("forwards to the landing route instead of rendering the legacy wizard", () => {
    OnboardingPage();

    expect(redirectMock).toHaveBeenCalledWith(WEB_CANONICAL_LANDING_HREF);
  });
});
