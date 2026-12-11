"use client";

import { DesktopSignInProvider } from "@repo/api/src/types/desktop-authorize-url";
import { CLERK_OAUTH_STRATEGY } from "@repo/app/shared/lib/clerk-oauth-strategy";
import { useCallback, useRef, useState } from "react";
import { describeClerkError } from "./clerk-error-message";
import type { ClerkExternalAccount, ClerkUser } from "./profile-identity";

export type SignInMethodActionState = {
  pending: boolean;
  error: string | null;
  unreconciled: boolean;
};

const IDLE_ACTION_STATE: SignInMethodActionState = {
  pending: false,
  error: null,
  unreconciled: false,
};

export type UseSignInMethodActionsInput = {
  user: ClerkUser | null | undefined;
  githubAuthorizeHref: string;
};

export type UseSignInMethodActions = {
  getActionState: (provider: string) => SignInMethodActionState;
  connect: (provider: string) => Promise<void>;
  disconnect: (provider: string) => Promise<void>;
  retry: (provider: string) => Promise<void>;
};

function accountsFor(
  user: ClerkUser | null | undefined,
  provider: string
): ClerkExternalAccount[] {
  if (!user) {
    return [];
  }
  return user.externalAccounts.filter(
    (account) => account.provider === provider
  );
}

type ClerkOauthStrategy =
  (typeof CLERK_OAUTH_STRATEGY)[keyof typeof CLERK_OAUTH_STRATEGY];

function isClerkOauthProvider(
  provider: string
): provider is keyof typeof CLERK_OAUTH_STRATEGY {
  return Object.hasOwn(CLERK_OAUTH_STRATEGY, provider);
}

function clerkStrategyFor(provider: string): ClerkOauthStrategy | null {
  return isClerkOauthProvider(provider) ? CLERK_OAUTH_STRATEGY[provider] : null;
}

const UNSUPPORTED_PROVIDER_MESSAGE =
  "This sign-in method can't be changed from here yet.";

const NO_REDIRECT_MESSAGE =
  "We couldn't start the sign-in flow. Try again in a moment.";

const NO_USER_MESSAGE =
  "We couldn't read your account. Reload the page and try again.";

export function useSignInMethodActions(
  input: UseSignInMethodActionsInput
): UseSignInMethodActions {
  const { user, githubAuthorizeHref } = input;
  const [states, setStates] = useState<
    ReadonlyMap<string, SignInMethodActionState>
  >(() => new Map());
  const inFlight = useRef<Map<string, Promise<void>>>(new Map());

  const patch = useCallback(
    (provider: string, next: Partial<SignInMethodActionState>) => {
      setStates((previous) => {
        const merged = new Map(previous);
        merged.set(provider, {
          ...(previous.get(provider) ?? IDLE_ACTION_STATE),
          ...next,
        });
        return merged;
      });
    },
    []
  );

  const getActionState = useCallback(
    (provider: string) => states.get(provider) ?? IDLE_ACTION_STATE,
    [states]
  );

  const run = useCallback(
    (provider: string, action: () => Promise<void>): Promise<void> => {
      const existing = inFlight.current.get(provider);
      if (existing !== undefined) {
        return existing;
      }
      patch(provider, { pending: true, error: null, unreconciled: false });
      const started = (async () => {
        try {
          await action();
        } catch (error) {
          patch(provider, { error: describeClerkError(error) });
        } finally {
          inFlight.current.delete(provider);
          patch(provider, { pending: false });
        }
      })();
      inFlight.current.set(provider, started);
      return started;
    },
    [patch]
  );

  const reconcileUser = useCallback(
    async (currentUser: ClerkUser, provider: string) => {
      try {
        await currentUser.reload();
      } catch {
        patch(provider, { unreconciled: true });
      }
    },
    [patch]
  );

  const destroyProviderAccounts = useCallback(
    async (currentUser: ClerkUser, provider: string): Promise<number> => {
      let destroyed = 0;
      try {
        for (const account of accountsFor(currentUser, provider)) {
          await account.destroy();
          destroyed += 1;
        }
      } catch (error) {
        if (destroyed > 0) {
          await reconcileUser(currentUser, provider);
        }
        throw error;
      }
      return destroyed;
    },
    [reconcileUser]
  );

  const startOauthConnect = useCallback(
    async (provider: string) => {
      if (!user) {
        throw new Error(NO_USER_MESSAGE);
      }
      const strategy = clerkStrategyFor(provider);
      if (strategy === null) {
        throw new Error(UNSUPPORTED_PROVIDER_MESSAGE);
      }
      const created = await user.createExternalAccount({
        redirectUrl: globalThis.location.href,
        strategy,
      });
      const redirectUrl =
        created.verification?.externalVerificationRedirectURL ?? null;
      if (redirectUrl === null) {
        await reconcileUser(user, provider);
        throw new Error(NO_REDIRECT_MESSAGE);
      }
      globalThis.location.assign(redirectUrl.href);
    },
    [reconcileUser, user]
  );

  const connect = useCallback(
    (provider: string) =>
      run(provider, async () => {
        if (provider === DesktopSignInProvider.GitHub) {
          globalThis.location.assign(githubAuthorizeHref);
          return;
        }
        await startOauthConnect(provider);
      }),
    [githubAuthorizeHref, run, startOauthConnect]
  );

  const disconnect = useCallback(
    (provider: string) =>
      run(provider, async () => {
        if (!user) {
          return;
        }
        const destroyed = await destroyProviderAccounts(user, provider);
        if (destroyed > 0) {
          await reconcileUser(user, provider);
        }
      }),
    [destroyProviderAccounts, reconcileUser, run, user]
  );

  const retry = useCallback(
    (provider: string) =>
      run(provider, async () => {
        if (provider === DesktopSignInProvider.GitHub) {
          globalThis.location.assign(githubAuthorizeHref);
          return;
        }
        if (clerkStrategyFor(provider) === null) {
          throw new Error(UNSUPPORTED_PROVIDER_MESSAGE);
        }
        if (!user) {
          throw new Error(NO_USER_MESSAGE);
        }
        const destroyed = await destroyProviderAccounts(user, provider);
        try {
          await startOauthConnect(provider);
        } catch (error) {
          if (destroyed > 0) {
            await reconcileUser(user, provider);
          }
          throw error;
        }
      }),
    [
      destroyProviderAccounts,
      githubAuthorizeHref,
      reconcileUser,
      run,
      startOauthConnect,
      user,
    ]
  );

  return { getActionState, connect, disconnect, retry };
}
