import { afterEach, describe, expect, it, vi } from "vitest";
import { startApiServer } from "../start-api-server";

vi.mock("next", () => ({
  default: () => ({
    prepare: () => Promise.resolve(),
    getRequestHandler: () => () => Promise.resolve(),
  }),
}));

// example-infrastructure `_envcommon/api-ecs.hcl` `alb_idle_timeout`, in ms.
const API_ECS_ALB_IDLE_TIMEOUT_MS = 350_000;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("startApiServer keep-alive (ISS-14751)", () => {
  it("keeps idle connections open past the api-ecs ALB idle timeout, with headersTimeout above keepAliveTimeout and not pre-empted by requestTimeout", async () => {
    vi.stubEnv("HOST", "127.0.0.1");
    vi.stubEnv("PORT", "0");
    vi.spyOn(console, "log").mockImplementation(() => undefined);

    const { server } = await startApiServer();
    try {
      expect(server.keepAliveTimeout).toBeGreaterThan(
        API_ECS_ALB_IDLE_TIMEOUT_MS
      );
      expect(server.headersTimeout).toBeGreaterThan(server.keepAliveTimeout);
      // Node runs both deadlines from the message start, so a lower
      // requestTimeout answers unfinished headers with a 408 first (#10337).
      expect(server.requestTimeout).toBeGreaterThanOrEqual(
        server.headersTimeout
      );
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
