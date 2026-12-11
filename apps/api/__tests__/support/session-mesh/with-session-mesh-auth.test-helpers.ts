import type { NextRequest } from "next/server";
import type { createTestAuthContext } from "@/__tests__/utils/auth-helpers";
import type { AuthenticatedHandler, RouteContext } from "@/lib/auth/with-auth";

export type SessionMeshAuthTestMocks = {
  authOptions: unknown[];
  userId: string;
  organizationId: string;
};

export function buildSessionMeshAuthMock(
  mocks: SessionMeshAuthTestMocks,
  makeAuthContext: typeof createTestAuthContext
) {
  return (
    handler: AuthenticatedHandler<unknown>,
    options?: { requiredScopes?: string[] }
  ) => {
    mocks.authOptions.push(options);
    return (request: NextRequest, context: RouteContext) => {
      const auth = makeAuthContext();
      return handler(
        {
          ...auth,
          user: {
            ...auth.user,
            id: mocks.userId,
            organizationId: mocks.organizationId,
          },
        },
        request,
        context.params
      );
    };
  };
}
