"use client";

import type { AuthAdapter, AuthSnapshot } from "./auth-adapter";
import { useAuthAdapter, useOptionalAuthAdapter } from "./provider";

export function useAuthSnapshot(): AuthSnapshot {
  return useAuthAdapter().useAuthSnapshot();
}

const NO_AUTH_SNAPSHOT: AuthSnapshot = {
  isLoaded: true,
  userId: null,
  orgId: null,
  getToken: () => Promise.resolve(null),
};

const NO_AUTH_ADAPTER: AuthAdapter = {
  useAuthSnapshot: () => NO_AUTH_SNAPSHOT,
};

export function useOptionalAuthSnapshot(): AuthSnapshot {
  const adapter = useOptionalAuthAdapter() ?? NO_AUTH_ADAPTER;
  return adapter.useAuthSnapshot();
}
