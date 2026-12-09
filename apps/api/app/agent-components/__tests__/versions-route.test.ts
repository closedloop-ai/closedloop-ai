import { Result, Status } from "@repo/api/src/types/result";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  authOptions: [] as unknown[],
}));
vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth: (
    handler: (...args: unknown[]) => Promise<Response>,
    options: unknown
  ) => {
    mocks.authOptions.push(options);
    return (
      request: NextRequest,
      context: { params: Promise<Record<string, string>> }
    ) =>
      handler(
        { user: { id: "user-1", clerkId: "clerk-1", organizationId: "org-1" } },
        request,
        context.params
      );
  },
}));
vi.mock("../service", () => ({
  agentComponentsService: { createAuthoredRevision: mocks.create },
}));

import { POST } from "../[slug]/versions/route";

const slug = "subagent::reviewer";
const context = () => ({ params: Promise.resolve({ slug }) });

function post(body: unknown) {
  return POST(
    new NextRequest(
      `http://localhost/agent-components/${encodeURIComponent(slug)}/versions`,
      { method: "POST", body: JSON.stringify(body) }
    ),
    context()
  );
}

beforeEach(() => {
  mocks.create.mockResolvedValue(Result.ok({ hash: "abc123" }));
});

describe("POST /agent-components/{slug}/versions", () => {
  it("requires the write scope", () => {
    expect(mocks.authOptions).toEqual([{ requiredScopes: ["write"] }]);
  });

  it("hands the caller's org and user, the route slug and the body to the service, and returns the resolved hash", async () => {
    const response = await post({ content: "edited", forkedFromHash: "f00" });

    expect(response.status).toBe(200);
    expect(mocks.create).toHaveBeenCalledWith({
      organizationId: "org-1",
      userId: "user-1",
      slug,
      content: "edited",
      forkedFromHash: "f00",
    });
    expect((await response.json()).data).toEqual({ hash: "abc123" });
  });

  it("maps NotFound to 404", async () => {
    mocks.create.mockResolvedValue(Result.err(Status.NotFound));

    const response = await post({ content: "edited", forkedFromHash: "f00" });

    expect(response.status).toBe(404);
  });

  it.each([
    ["no body fields", {}],
    ["a missing parent hash", { content: "edited" }],
    ["an empty parent hash", { content: "edited", forkedFromHash: "" }],
    ["non-string content", { content: 7, forkedFromHash: "f00" }],
    ["empty content", { content: "", forkedFromHash: "f00" }],
    ["whitespace-only content", { content: " \n\t ", forkedFromHash: "f00" }],
    [
      "content past the definition cap",
      { content: "x".repeat(262_145), forkedFromHash: "f00" },
    ],
  ])("rejects %s with 400 before reaching the service", async (_, body) => {
    const response = await post(body);

    expect(response.status).toBe(400);
    expect(mocks.create).not.toHaveBeenCalled();
  });
});
