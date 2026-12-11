import { GitHubClerkLinkClientFailureStage } from "@repo/api/src/types/github";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const recordClerkLinkClientFailureMock = vi.fn();

const AUTH_ORGANIZATION_ID = "org-1";
const AUTH_USER_ID = "user-1";

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (
      handler: (
        context: { user: { id: string; organizationId: string } },
        request: Request
      ) => Promise<Response>
    ) =>
    (request: Request) =>
      handler(
        { user: { id: AUTH_USER_ID, organizationId: AUTH_ORGANIZATION_ID } },
        request
      ),
}));

vi.mock("@/app/integrations/github/clerk-link-service", () => ({
  recordClerkLinkClientFailure: recordClerkLinkClientFailureMock,
}));

const { POST } = await import("./route");

function request(body: unknown) {
  return new NextRequest(
    "http://localhost/integrations/github/clerk-link/client-failure",
    { body: JSON.stringify(body), method: "POST" }
  );
}

const EMPTY_CONTEXT = { params: Promise.resolve({}) };

beforeEach(() => {
  vi.clearAllMocks();
});

describe("POST /integrations/github/clerk-link/client-failure", () => {
  it("records the reported Clerk code against the authenticated caller", async () => {
    const response = await POST(
      request({ clerkErrorCode: "external_account_exists" }),
      EMPTY_CONTEXT
    );

    expect(response.status).toBe(200);
    expect(recordClerkLinkClientFailureMock).toHaveBeenCalledWith({
      apiErrorCode: undefined,
      apiErrorStatus: undefined,
      clerkErrorCode: "external_account_exists",
      organizationId: AUTH_ORGANIZATION_ID,
      stage: GitHubClerkLinkClientFailureStage.Threw,
      userId: AUTH_USER_ID,
    });
  });

  it("still records a report that carried no Clerk code", async () => {
    const response = await POST(request({}), EMPTY_CONTEXT);

    expect(response.status).toBe(200);
    expect(recordClerkLinkClientFailureMock).toHaveBeenCalledWith({
      apiErrorCode: undefined,
      apiErrorStatus: undefined,
      clerkErrorCode: undefined,
      organizationId: AUTH_ORGANIZATION_ID,
      stage: GitHubClerkLinkClientFailureStage.Threw,
      userId: AUTH_USER_ID,
    });
  });

  it("strips unknown fields instead of refusing the report", async () => {
    const response = await POST(
      request({
        clerkErrorCode: "identification_deletion_failed",
        organizationId: "org-attacker",
        unknownFutureField: true,
      }),
      EMPTY_CONTEXT
    );

    expect(response.status).toBe(200);
    expect(recordClerkLinkClientFailureMock).toHaveBeenCalledWith({
      apiErrorCode: undefined,
      apiErrorStatus: undefined,
      clerkErrorCode: "identification_deletion_failed",
      organizationId: AUTH_ORGANIZATION_ID,
      stage: GitHubClerkLinkClientFailureStage.Threw,
      userId: AUTH_USER_ID,
    });
  });

  it("records the API status and code a sync-leg throw carried", async () => {
    const response = await POST(
      request({
        apiErrorCode: "client_request_timeout",
        apiErrorStatus: 0,
        stage: GitHubClerkLinkClientFailureStage.Threw,
      }),
      EMPTY_CONTEXT
    );

    expect(response.status).toBe(200);
    expect(recordClerkLinkClientFailureMock).toHaveBeenCalledWith({
      apiErrorCode: "client_request_timeout",
      apiErrorStatus: 0,
      clerkErrorCode: undefined,
      organizationId: AUTH_ORGANIZATION_ID,
      stage: GitHubClerkLinkClientFailureStage.Threw,
      userId: AUTH_USER_ID,
    });
  });

  it("records a stage that carries no error code at all", async () => {
    const response = await POST(
      request({
        stage: GitHubClerkLinkClientFailureStage.ReauthorizeNoConsentUrl,
      }),
      EMPTY_CONTEXT
    );

    expect(response.status).toBe(200);
    expect(recordClerkLinkClientFailureMock).toHaveBeenCalledWith({
      apiErrorCode: undefined,
      apiErrorStatus: undefined,
      clerkErrorCode: undefined,
      organizationId: AUTH_ORGANIZATION_ID,
      stage: GitHubClerkLinkClientFailureStage.ReauthorizeNoConsentUrl,
      userId: AUTH_USER_ID,
    });
  });

  it("refuses an unknown stage rather than mislabelling the record", async () => {
    const response = await POST(
      request({ stage: "a_stage_this_server_does_not_know" }),
      EMPTY_CONTEXT
    );

    expect(response.status).toBe(400);
    expect(recordClerkLinkClientFailureMock).not.toHaveBeenCalled();
  });

  it("refuses a malformed code rather than recording it", async () => {
    const response = await POST(request({ clerkErrorCode: "" }), EMPTY_CONTEXT);

    expect(response.status).toBe(400);
    expect(recordClerkLinkClientFailureMock).not.toHaveBeenCalled();
  });
});
