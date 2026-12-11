import { describe, expect, it } from "vitest";
import { isNextDevMode } from "../start-api-server";

describe("isNextDevMode", () => {
  it("is dev only under NODE_ENV=development", () => {
    expect(isNextDevMode({ NODE_ENV: "development" })).toBe(true);
  });

  it("serves the build under NODE_ENV=production", () => {
    expect(isNextDevMode({ NODE_ENV: "production" })).toBe(false);
  });

  it("serves the build under NODE_ENV=test (the Clerk-free e2e API)", () => {
    expect(isNextDevMode({ NODE_ENV: "test" })).toBe(false);
  });

  it("serves the build when NODE_ENV is absent", () => {
    expect(isNextDevMode({} as NodeJS.ProcessEnv)).toBe(false);
  });
});
