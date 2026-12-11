"use client";

import { useAuthAdapter } from "./provider";

export function useOrganizationIdentityResync(): (
  nextOrgSlug: string
) => Promise<void> {
  const adapter = useAuthAdapter();
  const useResync = adapter.useOrganizationIdentityResync ?? useNoResync;
  return useResync();
}

function noResync(): Promise<void> {
  return Promise.resolve();
}

function useNoResync(): (nextOrgSlug: string) => Promise<void> {
  return noResync;
}
