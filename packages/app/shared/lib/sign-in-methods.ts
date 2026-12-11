import { DesktopSignInProvider } from "@repo/api/src/types/desktop-authorize-url";
import { CLERK_OAUTH_STRATEGY } from "./clerk-oauth-strategy";

export const SignInMethodStatus = {
  Connected: "connected",
  Unverified: "unverified",
  Disconnected: "disconnected",
} as const;

export type SignInMethodStatus =
  (typeof SignInMethodStatus)[keyof typeof SignInMethodStatus];

export type SignInExternalAccount = {
  provider: string;
  emailAddress?: string;
  username?: string;
  verificationStatus?: string | null;
};

export type SignInMethodConnection = {
  provider: string;
  status: SignInMethodStatus;
  detail: string | null;
  isCurrentSignIn: boolean;
  isKnownProvider: boolean;
};

export type DeriveSignInMethodsInput = {
  accounts: readonly SignInExternalAccount[];
  lastAuthenticationStrategy: string | null;
};

const VERIFIED_STATUS = "verified";

const KNOWN_SIGN_IN_PROVIDERS: readonly string[] = Object.values(
  DesktopSignInProvider
);

function oauthStrategyFor(provider: string): string {
  return Object.hasOwn(CLERK_OAUTH_STRATEGY, provider)
    ? CLERK_OAUTH_STRATEGY[provider as DesktopSignInProvider]
    : `oauth_${provider}`;
}

function detailFor(account: SignInExternalAccount): string | null {
  return account.username || account.emailAddress || null;
}

function isVerified(account: SignInExternalAccount): boolean {
  return account.verificationStatus === VERIFIED_STATUS;
}

function statusFor(account: SignInExternalAccount | undefined) {
  if (account === undefined) {
    return SignInMethodStatus.Disconnected;
  }
  return isVerified(account)
    ? SignInMethodStatus.Connected
    : SignInMethodStatus.Unverified;
}

function isCurrentSignInProvider(
  provider: string,
  strategy: string | null
): boolean {
  return strategy === oauthStrategyFor(provider);
}

function selectSignInAccount(
  accounts: readonly SignInExternalAccount[],
  provider: string
): SignInExternalAccount | undefined {
  let chosen: SignInExternalAccount | undefined;
  for (const account of accounts) {
    if (account.provider !== provider) {
      continue;
    }
    if (chosen === undefined || (!isVerified(chosen) && isVerified(account))) {
      chosen = account;
    }
  }
  return chosen;
}

function connectionFor(
  provider: string,
  account: SignInExternalAccount | undefined,
  input: DeriveSignInMethodsInput
): SignInMethodConnection {
  const status = statusFor(account);
  return {
    provider,
    status,
    detail: account ? detailFor(account) : null,
    isCurrentSignIn:
      status === SignInMethodStatus.Connected &&
      isCurrentSignInProvider(provider, input.lastAuthenticationStrategy),
    isKnownProvider: KNOWN_SIGN_IN_PROVIDERS.includes(provider),
  };
}

export function deriveSignInMethods(
  input: DeriveSignInMethodsInput
): SignInMethodConnection[] {
  const known = KNOWN_SIGN_IN_PROVIDERS.map((provider) =>
    connectionFor(
      provider,
      selectSignInAccount(input.accounts, provider),
      input
    )
  );

  const unknown = unknownProvidersIn(input.accounts).map((provider) =>
    connectionFor(
      provider,
      selectSignInAccount(input.accounts, provider),
      input
    )
  );

  return [...known, ...unknown];
}

function unknownProvidersIn(
  accounts: readonly SignInExternalAccount[]
): string[] {
  const seen: string[] = [];
  for (const account of accounts) {
    if (
      !(
        KNOWN_SIGN_IN_PROVIDERS.includes(account.provider) ||
        seen.includes(account.provider)
      )
    ) {
      seen.push(account.provider);
    }
  }
  return seen;
}
