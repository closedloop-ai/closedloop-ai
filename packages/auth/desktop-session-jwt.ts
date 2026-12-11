import { randomUUID } from "node:crypto";
import { decodeProtectedHeader, jwtVerify, SignJWT } from "jose";
import { getRunnerSecret as loadHsSecretFromEnv } from "./runner-jwt-base";

export const DESKTOP_SESSION_ISSUER = "closedloop-api";
export const DESKTOP_SESSION_AUDIENCE = "closedloop-desktop";

export const DESKTOP_SESSION_JWT_TYP = "desktop-session+jwt";

export const DESKTOP_SESSION_JWT_SECRET_ENV = "DESKTOP_SESSION_JWT_SECRET";

export const DEFAULT_ACCESS_TOKEN_TTL_SECONDS = 15 * 60;

function getSecret(): Uint8Array {
  return loadHsSecretFromEnv(DESKTOP_SESSION_JWT_SECRET_ENV);
}

export type DesktopAccessTokenIssueClaims = {
  userId: string;
  organizationId: string;
  sessionId: string;
  gatewayId?: string;
};

export type DesktopAccessTokenIssueOverrides = {
  tokenJti?: string;
  issuedAt?: number;
  expiresAt?: number;
};

export type DesktopAccessTokenIssueResult = {
  token: string;
  tokenId: string;
  expiresAt: Date;
};

export type DesktopSessionClaims = {
  userId: string;
  organizationId: string;
  sessionId: string;
  gatewayId?: string;
  tokenId: string;
  issuedAt: number;
  expiresAt: number;
};

export async function issueDesktopAccessToken(
  claims: DesktopAccessTokenIssueClaims,
  ttlSeconds = DEFAULT_ACCESS_TOKEN_TTL_SECONDS,
  overrides?: DesktopAccessTokenIssueOverrides
): Promise<DesktopAccessTokenIssueResult> {
  const now = Math.floor(Date.now() / 1000);
  const issuedAt = overrides?.issuedAt ?? now;
  const expiresAtEpoch = overrides?.expiresAt ?? issuedAt + ttlSeconds;
  const tokenId = overrides?.tokenJti ?? randomUUID();

  const payload: Record<string, string> = {
    orgId: claims.organizationId,
    sid: claims.sessionId,
  };
  if (claims.gatewayId) {
    payload.gatewayId = claims.gatewayId;
  }

  const token = await new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256", typ: DESKTOP_SESSION_JWT_TYP })
    .setSubject(claims.userId)
    .setJti(tokenId)
    .setAudience(DESKTOP_SESSION_AUDIENCE)
    .setIssuer(DESKTOP_SESSION_ISSUER)
    .setIssuedAt(issuedAt)
    .setExpirationTime(expiresAtEpoch)
    .sign(getSecret());

  return { token, tokenId, expiresAt: new Date(expiresAtEpoch * 1000) };
}

export async function verifyDesktopAccessToken(
  token: string
): Promise<DesktopSessionClaims> {
  const { payload, protectedHeader } = await jwtVerify(token, getSecret(), {
    audience: DESKTOP_SESSION_AUDIENCE,
    issuer: DESKTOP_SESSION_ISSUER,
  });

  if (protectedHeader.typ !== DESKTOP_SESSION_JWT_TYP) {
    throw new Error("Invalid desktop session token: wrong typ");
  }
  if (!payload.sub || typeof payload.sub !== "string") {
    throw new Error("Invalid desktop session token: missing sub");
  }
  if (!payload.jti || typeof payload.jti !== "string") {
    throw new Error("Invalid desktop session token: missing jti");
  }
  const orgId = payload.orgId;
  if (!orgId || typeof orgId !== "string") {
    throw new Error("Invalid desktop session token: missing orgId");
  }
  const sessionId = payload.sid;
  if (!sessionId || typeof sessionId !== "string") {
    throw new Error("Invalid desktop session token: missing sid");
  }
  if (typeof payload.iat !== "number") {
    throw new Error("Invalid desktop session token: missing iat");
  }
  if (typeof payload.exp !== "number") {
    throw new Error("Invalid desktop session token: missing exp");
  }

  const claims: DesktopSessionClaims = {
    userId: payload.sub,
    organizationId: orgId,
    sessionId,
    tokenId: payload.jti,
    issuedAt: payload.iat,
    expiresAt: payload.exp,
  };
  if (typeof payload.gatewayId === "string") {
    claims.gatewayId = payload.gatewayId;
  }
  return claims;
}

export function isDesktopSessionToken(token: string): boolean {
  try {
    return decodeProtectedHeader(token).typ === DESKTOP_SESSION_JWT_TYP;
  } catch {
    return false;
  }
}
