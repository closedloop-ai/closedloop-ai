import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  user: { id: "user-1", organizationId: "org-1" },
  exportImplementationPlan: vi.fn(),
}));

vi.mock("@/lib/auth/with-auth", () => ({
  withAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    (request: NextRequest) =>
      handler({ user: mocks.user }, request),
}));

const routeContext = { params: Promise.resolve({}) };

vi.mock("../service", () => ({
  linearService: { exportImplementationPlan: mocks.exportImplementationPlan },
}));

import { POST } from "./route";

function request() {
  return new NextRequest(
    "https://api.example.test/integrations/linear/export",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        documentId: "11111111-1111-4111-8111-111111111111",
        teamId: "team-1",
      }),
    }
  );
}

describe("POST /integrations/linear/export status mapping", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reports a failed task extraction as a server error, not a bad request", async () => {
    mocks.exportImplementationPlan.mockResolvedValue({
      success: false,
      error: "Failed to extract tasks from implementation plan",
      status: 500,
    });

    const response = await POST(request(), routeContext);

    expect(response.status).toBe(500);
  });

  it("reports a missing artifact as 404", async () => {
    mocks.exportImplementationPlan.mockResolvedValue({
      success: false,
      error: "Artifact not found",
      status: 404,
    });

    const response = await POST(request(), routeContext);

    expect(response.status).toBe(404);
  });

  it("reports an upstream Linear failure as 502", async () => {
    mocks.exportImplementationPlan.mockResolvedValue({
      success: false,
      error: "Linear token expired. Please reconnect Linear.",
      status: 502,
    });

    const response = await POST(request(), routeContext);
    const body = await response.json();

    expect(response.status).toBe(502);
    expect(body.error).toBe("Linear token expired. Please reconnect Linear.");
  });

  it("reports an unknown team as 403 and says which answer it is", async () => {
    mocks.exportImplementationPlan.mockResolvedValue({
      success: false,
      error: "Team not found in your Linear workspace",
      status: 403,
    });

    const response = await POST(request(), routeContext);
    const body = await response.json();

    expect(response.status).toBe(403);
    expect(body.error).toBe("Team not found in your Linear workspace");
  });

  it("still reports caller misuse as 400", async () => {
    mocks.exportImplementationPlan.mockResolvedValue({
      success: false,
      error: "Only approved implementation plans can be exported to Linear",
      status: 400,
    });

    const response = await POST(request(), routeContext);

    expect(response.status).toBe(400);
  });
});
