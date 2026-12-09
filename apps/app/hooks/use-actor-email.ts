"use client";

import { useUser } from "@repo/auth/client";

export type ActorEmail = {
  readonly email: string | null;
  readonly isLoaded: boolean;
};

export function useActorEmail(): ActorEmail {
  const { user, isLoaded } = useUser();

  return {
    email: user?.primaryEmailAddress?.emailAddress ?? null,
    isLoaded,
  };
}
