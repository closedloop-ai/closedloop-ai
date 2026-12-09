import { receiptRouteState } from "@/__tests__/support/lib/operation-receipt-route.test-mocks";
import { createTestAuthContext } from "@/__tests__/utils/auth-helpers";
import type { AuthContext } from "@/lib/auth/with-auth";

export function useSessionCaller(): void {
  const apiKeyContext = receiptRouteState.context as AuthContext;
  receiptRouteState.context = createTestAuthContext({
    user: apiKeyContext.user,
    authMethod: "session",
  });
}
