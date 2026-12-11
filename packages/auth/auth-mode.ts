export const AuthMode = {
  Clerk: "clerk",
  LocalTrusted: "local_trusted",
} as const;

export type AuthMode = (typeof AuthMode)[keyof typeof AuthMode];

export const E2E_LOCAL_TRUSTED_AUTH_ENV = "E2E_LOCAL_TRUSTED_AUTH";
export const E2E_LOCAL_TRUSTED_AUTH_ENABLED = "1";

const FORBIDDEN_VERCEL_ENVS = new Set(["production", "preview"]);

const DEPLOYED_APP_ENVIRONMENTS = new Set(["production", "stage"]);
const DEPLOYED_PLATFORM_ENVS = ["VERCEL", "AWS_EXECUTION_ENV"] as const;

export const LOCAL_TRUSTED_USER_ID = "user_e2e_local_trusted";
export const LOCAL_TRUSTED_ORG_ID = "org_e2e_local_trusted";
export const LOCAL_TRUSTED_ORG_SLUG = "closedloop-ai";
export const LOCAL_TRUSTED_SESSION_ID = "sess_e2eLocalTrustedSession00000";
export const LOCAL_TRUSTED_ORG_ROLE = "org:admin";
export const LOCAL_TRUSTED_USER_EMAIL = "e2e-local-trusted@closedloop.ai";

export function isLocalTrustedAuthConfigured(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  return env.AUTH_MODE === AuthMode.LocalTrusted;
}

export function isNonProductionEnvironment(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  if (env.NODE_ENV === "production") {
    return false;
  }
  if (env[E2E_LOCAL_TRUSTED_AUTH_ENV] !== E2E_LOCAL_TRUSTED_AUTH_ENABLED) {
    return false;
  }
  const vercelEnv = env.VERCEL_ENV;
  if (vercelEnv && FORBIDDEN_VERCEL_ENVS.has(vercelEnv)) {
    return false;
  }
  const appEnvironment = env.NEXT_PUBLIC_APP_ENVIRONMENT;
  if (appEnvironment && DEPLOYED_APP_ENVIRONMENTS.has(appEnvironment)) {
    return false;
  }
  return !DEPLOYED_PLATFORM_ENVS.some((key) => Boolean(env[key]));
}

export function isLocalTrustedAuthActive(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  if (!isLocalTrustedAuthConfigured(env)) {
    return false;
  }
  if (!isNonProductionEnvironment(env)) {
    throw new Error(
      "AUTH_MODE=local_trusted refused: it is only permitted outside production " +
        "with E2E_LOCAL_TRUSTED_AUTH=1, VERCEL_ENV not production/preview, " +
        "NEXT_PUBLIC_APP_ENVIRONMENT not production/stage, and neither VERCEL " +
        "nor AWS_EXECUTION_ENV set. " +
        "Unset AUTH_MODE (defaults to clerk) for real deployments."
    );
  }
  return true;
}

export const E2E_LOCAL_TRUSTED_USER_ID_ENV = "E2E_LOCAL_TRUSTED_USER_ID";
export const E2E_LOCAL_TRUSTED_ORG_ID_ENV = "E2E_LOCAL_TRUSTED_ORG_ID";
export const E2E_LOCAL_TRUSTED_ORG_SLUG_ENV = "E2E_LOCAL_TRUSTED_ORG_SLUG";
export const E2E_LOCAL_TRUSTED_ORG_NAME_ENV = "E2E_LOCAL_TRUSTED_ORG_NAME";
export const E2E_LOCAL_TRUSTED_USER_EMAIL_ENV = "E2E_LOCAL_TRUSTED_USER_EMAIL";
export const E2E_LOCAL_TRUSTED_USER_FIRST_NAME_ENV =
  "E2E_LOCAL_TRUSTED_USER_FIRST_NAME";
export const E2E_LOCAL_TRUSTED_USER_LAST_NAME_ENV =
  "E2E_LOCAL_TRUSTED_USER_LAST_NAME";

export type LocalTrustedIdentity = {
  readonly orgId: string;
  readonly orgSlug: string;
  readonly userId: string;
  readonly orgName?: string;
  readonly userEmail?: string;
  readonly userFirstName?: string;
  readonly userLastName?: string;
};

const LOCAL_TRUSTED_DEFAULT_IDENTITY: LocalTrustedIdentity = {
  orgId: LOCAL_TRUSTED_ORG_ID,
  orgSlug: LOCAL_TRUSTED_ORG_SLUG,
  userId: LOCAL_TRUSTED_USER_ID,
};

export function resolveLocalTrustedIdentity(
  env: NodeJS.ProcessEnv = process.env
): LocalTrustedIdentity {
  if (!isLocalTrustedAuthActive(env)) {
    return LOCAL_TRUSTED_DEFAULT_IDENTITY;
  }

  return {
    orgId: readIdentityOverride(
      env,
      E2E_LOCAL_TRUSTED_ORG_ID_ENV,
      LOCAL_TRUSTED_ORG_ID
    ),
    orgSlug: readIdentityOverride(
      env,
      E2E_LOCAL_TRUSTED_ORG_SLUG_ENV,
      LOCAL_TRUSTED_ORG_SLUG
    ),
    userId: readIdentityOverride(
      env,
      E2E_LOCAL_TRUSTED_USER_ID_ENV,
      LOCAL_TRUSTED_USER_ID
    ),
    ...readDisplayOverrides(env),
  };
}

function readIdentityOverride(
  env: NodeJS.ProcessEnv,
  key: string,
  fallback: string
): string {
  return env[key]?.trim() || fallback;
}

function readDisplayOverrides(
  env: NodeJS.ProcessEnv
): Pick<
  LocalTrustedIdentity,
  "orgName" | "userEmail" | "userFirstName" | "userLastName"
> {
  const orgName = env[E2E_LOCAL_TRUSTED_ORG_NAME_ENV]?.trim();
  const userEmail = env[E2E_LOCAL_TRUSTED_USER_EMAIL_ENV]?.trim();
  const userFirstName = env[E2E_LOCAL_TRUSTED_USER_FIRST_NAME_ENV]?.trim();
  const userLastName = env[E2E_LOCAL_TRUSTED_USER_LAST_NAME_ENV]?.trim();
  return {
    ...(orgName && { orgName }),
    ...(userEmail && { userEmail }),
    ...(userFirstName && { userFirstName }),
    ...(userLastName && { userLastName }),
  };
}

export const LOCAL_TRUSTED_USER_FIRST_NAME = "E2E";
export const LOCAL_TRUSTED_USER_LAST_NAME = "Local Trusted";
export const LOCAL_TRUSTED_USER_FULL_NAME = `${LOCAL_TRUSTED_USER_FIRST_NAME} ${LOCAL_TRUSTED_USER_LAST_NAME}`;
export const LOCAL_TRUSTED_USERNAME = "e2e-local-trusted";
export const LOCAL_TRUSTED_EMAIL_ADDRESS_ID = "idn_e2e_local_trusted";

export const LOCAL_TRUSTED_ORG_NAME = "E2E Local Trusted";
export const LOCAL_TRUSTED_EXTERNAL_ACCOUNT_PROVIDERS: readonly string[] = [];

export type LocalTrustedUserProfile = {
  readonly email: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly fullName: string;
};

export function resolveLocalTrustedUserProfile(
  identity: LocalTrustedIdentity
): LocalTrustedUserProfile {
  const firstName = identity.userFirstName ?? LOCAL_TRUSTED_USER_FIRST_NAME;
  const lastName = identity.userLastName ?? LOCAL_TRUSTED_USER_LAST_NAME;
  return {
    email: identity.userEmail ?? LOCAL_TRUSTED_USER_EMAIL,
    firstName,
    lastName,
    fullName: `${firstName} ${lastName}`,
  };
}

export function hasLocalTrustedDisplayOverrides(
  identity: LocalTrustedIdentity
): boolean {
  return (
    identity.orgName !== undefined ||
    identity.userEmail !== undefined ||
    identity.userFirstName !== undefined ||
    identity.userLastName !== undefined
  );
}
