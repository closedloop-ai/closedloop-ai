import path from "node:path";
import { config } from "dotenv";
import { vi } from "vitest";
import { installPostTeardownConsoleGuard } from "./utils/post-teardown-console-guard";

config({ path: path.resolve(import.meta.dirname, "../.env.local") });

process.env.DD_SERVICE = "api";

process.env.INTERNAL_API_SECRET = "test-internal-secret";

vi.mock("server-only", () => ({}));

vi.mock("@repo/analytics/server", () => ({
  analytics: {
    capture: vi.fn(),
    captureImmediate: vi.fn().mockResolvedValue(undefined),
    identify: vi.fn(),
    shutdown: vi.fn().mockResolvedValue(undefined),
  },
}));

installPostTeardownConsoleGuard();
