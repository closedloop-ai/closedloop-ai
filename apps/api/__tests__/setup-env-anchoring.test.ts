import path from "node:path";
import { describe, expect, it, vi } from "vitest";

const dotenvConfig = vi.fn();

vi.mock("dotenv", () => ({ config: dotenvConfig }));

const EXPECTED_ENV_FILE = path.resolve(import.meta.dirname, "../.env.local");

describe("apps/api vitest setup env loading (ISS-7952)", () => {
  it("loads apps/api/.env.local by absolute path, so a repo-root cwd gets the same env", async () => {
    vi.resetModules();
    dotenvConfig.mockClear();

    await import("./setup.ts");

    expect(dotenvConfig).toHaveBeenCalledWith({ path: EXPECTED_ENV_FILE });
    expect(path.isAbsolute(EXPECTED_ENV_FILE)).toBe(true);
  });
});
