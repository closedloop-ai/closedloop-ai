import { describe, expect, it, vi } from "vitest";
import { config } from "../proxy";

vi.mock("@repo/auth/proxy", () => ({
  authMiddleware: (callback: unknown) => callback,
}));
vi.mock("@repo/security/proxy", () => ({
  noseconeOptions: {},
  securityMiddleware: () => () => Promise.resolve(new Response()),
}));
vi.mock("@repo/internationalization/proxy", () => ({
  internationalizationMiddleware: () => undefined,
}));
vi.mock("@rescale/nemo", () => ({
  createNEMO: () => () => Promise.resolve(undefined),
}));
vi.mock("../env", () => ({ env: {} }));

describe("apps/web proxy matcher", () => {
  const matcher = new RegExp(`^${config.matcher[0]}$`);

  it("leaves the contact route handler out of the i18n rewrite", () => {
    expect(matcher.test("/api/contact")).toBe(false);
  });

  it("leaves the trailing-slash contact route out too (skipTrailingSlashRedirect)", () => {
    expect(matcher.test("/api/contact/")).toBe(false);
  });

  it("still runs on pages and on other paths", () => {
    expect(matcher.test("/legal/terms")).toBe(true);
    expect(matcher.test("/api/contact/other")).toBe(true);
  });
});
