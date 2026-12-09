import type { ApiKeySource } from "./generated/client";
import type { TransactionClient } from "./generated/internal/prismaNamespace";

export const ApiKeyAuthorizationStatus = {
  Authorized: "authorized",
  KeyUnusable: "key_unusable",
  UserInactive: "user_inactive",
  OrganizationInactive: "organization_inactive",
} as const;
export type ApiKeyAuthorizationStatus =
  (typeof ApiKeyAuthorizationStatus)[keyof typeof ApiKeyAuthorizationStatus];

export type AuthorizedApiKey = {
  id: string;
  userId: string;
  organizationId: string;
  scopes: string[];
  source: ApiKeySource;
  gatewayId: string | null;
  boundPublicKey: string | null;
  clerkUserId: string;
  organizationClerkId: string;
};

export type ApiKeyAuthorization =
  | {
      status: typeof ApiKeyAuthorizationStatus.Authorized;
      key: AuthorizedApiKey;
    }
  | { status: typeof ApiKeyAuthorizationStatus.KeyUnusable }
  | {
      status:
        | typeof ApiKeyAuthorizationStatus.UserInactive
        | typeof ApiKeyAuthorizationStatus.OrganizationInactive;
      apiKeyId: string;
      userId: string;
      organizationId: string;
    };

type ApiKeyAuthorizationRow = Omit<
  AuthorizedApiKey,
  "clerkUserId" | "organizationClerkId"
> & {
  userActive: boolean | null;
  clerkUserId: string | null;
  organizationActive: boolean | null;
  organizationClerkId: string | null;
};

export async function readApiKeyAuthorization(
  db: Pick<TransactionClient, "$queryRaw">,
  keyHash: string,
  now: Date
): Promise<ApiKeyAuthorization> {
  const [row] = await db.$queryRaw<ApiKeyAuthorizationRow[]>`
    SELECT
      k.id,
      k.user_id AS "userId",
      k.organization_id AS "organizationId",
      k.scopes,
      k.source,
      k.gateway_id AS "gatewayId",
      k.bound_public_key AS "boundPublicKey",
      u.active AS "userActive",
      u.clerk_id AS "clerkUserId",
      o.active AS "organizationActive",
      o.clerk_id AS "organizationClerkId"
    FROM api_keys k
    LEFT JOIN users u
      ON u.id = k.user_id AND u.organization_id = k.organization_id
    LEFT JOIN organizations o ON o.id = k.organization_id
    WHERE k.key_hash = ${keyHash}
      AND k.revoked_at IS NULL
      AND (k.expires_at IS NULL OR k.expires_at > ${now})
  `;
  return decideApiKeyAuthorization(row);
}

function decideApiKeyAuthorization(
  row: ApiKeyAuthorizationRow | undefined
): ApiKeyAuthorization {
  if (!row) {
    return { status: ApiKeyAuthorizationStatus.KeyUnusable };
  }
  const principal = decidePrincipal(row);
  if (principal.status !== ApiKeyAuthorizationStatus.Authorized) {
    return {
      status: principal.status,
      apiKeyId: row.id,
      userId: row.userId,
      organizationId: row.organizationId,
    };
  }
  return {
    status: ApiKeyAuthorizationStatus.Authorized,
    key: {
      id: row.id,
      userId: row.userId,
      organizationId: row.organizationId,
      scopes: row.scopes,
      source: row.source,
      gatewayId: row.gatewayId,
      boundPublicKey: row.boundPublicKey,
      clerkUserId: principal.clerkUserId,
      organizationClerkId: principal.organizationClerkId,
    },
  };
}

type PrincipalRow = Pick<
  ApiKeyAuthorizationRow,
  "userActive" | "clerkUserId" | "organizationActive" | "organizationClerkId"
>;

function decidePrincipal(row: PrincipalRow):
  | {
      status:
        | typeof ApiKeyAuthorizationStatus.UserInactive
        | typeof ApiKeyAuthorizationStatus.OrganizationInactive;
    }
  | {
      status: typeof ApiKeyAuthorizationStatus.Authorized;
      clerkUserId: string;
      organizationClerkId: string;
    } {
  if (!(row.userActive && row.clerkUserId)) {
    return { status: ApiKeyAuthorizationStatus.UserInactive };
  }
  if (!(row.organizationActive && row.organizationClerkId)) {
    return { status: ApiKeyAuthorizationStatus.OrganizationInactive };
  }
  return {
    status: ApiKeyAuthorizationStatus.Authorized,
    clerkUserId: row.clerkUserId,
    organizationClerkId: row.organizationClerkId,
  };
}
