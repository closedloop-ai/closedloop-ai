import type { useAuth } from "@clerk/nextjs";
import {
  LOCAL_TRUSTED_ORG_ROLE,
  LOCAL_TRUSTED_SESSION_ID,
  type LocalTrustedIdentity,
} from "./auth-mode";

type SignedInWithOrganization = Extract<
  ReturnType<typeof useAuth>,
  { orgId: string }
>;
export type LocalTrustedSessionClaims =
  SignedInWithOrganization["sessionClaims"];

export const SYNTHETIC_ISSUED_AT_SECONDS = 0;
const SYNTHETIC_EXPIRY_SECONDS = 4_102_444_800;

export function buildLocalTrustedSessionClaims(
  identity: LocalTrustedIdentity
): LocalTrustedSessionClaims {
  return {
    __raw: "",
    azp: undefined,
    exp: SYNTHETIC_EXPIRY_SECONDS,
    iat: SYNTHETIC_ISSUED_AT_SECONDS,
    iss: "https://local-trusted.e2e.test",
    nbf: SYNTHETIC_ISSUED_AT_SECONDS,
    org_id: identity.orgId,
    org_permissions: [],
    org_role: LOCAL_TRUSTED_ORG_ROLE,
    org_slug: identity.orgSlug,
    sid: LOCAL_TRUSTED_SESSION_ID,
    sub: identity.userId,
  };
}

export function hasLocalTrustedRole(params: { role?: string }): boolean {
  return params.role === LOCAL_TRUSTED_ORG_ROLE;
}
