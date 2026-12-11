import type { AuthAdapter, AuthSnapshot } from "./auth-adapter";

export type StaticAuthOptions = Partial<AuthSnapshot>;

export function createStaticAuthAdapter(
  options: StaticAuthOptions = {}
): AuthAdapter {
  const snapshot: AuthSnapshot = {
    isLoaded: true,
    userId: "user_test",
    orgId: "org_test",
    getToken: () => Promise.resolve("test-token"),
    ...options,
  };

  return {
    useAuthSnapshot: () => snapshot,
  };
}
