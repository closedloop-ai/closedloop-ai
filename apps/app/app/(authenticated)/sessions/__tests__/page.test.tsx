import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  redirect: vi.fn(),
}));

vi.mock("@repo/auth/server", () => ({
  auth: mocks.auth,
}));

vi.mock("next/navigation", () => ({
  redirect: mocks.redirect,
}));

import LegacySessionsRedirect from "../page";

const ORG_SLUG = "acme";

describe("legacy /sessions redirect (FEA-4155)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("redirects to the org Sessions route when the session carries a valid org slug", async () => {
    mocks.auth.mockResolvedValue({ orgSlug: ORG_SLUG });

    await LegacySessionsRedirect();

    expect(mocks.redirect).toHaveBeenCalledWith(`/${ORG_SLUG}/sessions`);
  });

  it("falls back to the app root when no org slug is present", async () => {
    mocks.auth.mockResolvedValue({ orgSlug: null });

    await LegacySessionsRedirect();

    expect(mocks.redirect).toHaveBeenCalledWith("/");
  });

  it("falls back to the app root when the org slug is malformed", async () => {
    mocks.auth.mockResolvedValue({ orgSlug: "Not A Valid Slug!" });

    await LegacySessionsRedirect();

    expect(mocks.redirect).toHaveBeenCalledWith("/");
  });
});
