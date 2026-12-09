import { StsCallerHeader } from "@repo/realtime-contract/sts-caller";
import type { Context, MiddlewareHandler, Next } from "hono";
import { emptyResponse, errorResponse, HttpServiceErrorCode } from "./errors";
import {
  InternalOidcVerdict,
  type InternalOidcVerifier,
} from "./internal-oidc";
import { InternalStsRefusal, type InternalStsVerifier } from "./internal-sts";

export const InternalAuthKind = {
  Oidc: "oidc",
  Sts: "sts",
} as const;
export type InternalAuthKind =
  (typeof InternalAuthKind)[keyof typeof InternalAuthKind];

export type InternalAuthVariables = {
  internalOidcRejection: string | undefined;
  internalStsRejection: string | undefined;
  internalAuth: InternalAuthKind | undefined;
};

type InternalAuthContext = Context<{ Variables: InternalAuthVariables }>;

export function requireInternalAuth({
  verifyOidc,
  verifySts,
}: {
  verifyOidc: InternalOidcVerifier;
  verifySts?: InternalStsVerifier;
}): MiddlewareHandler<{ Variables: InternalAuthVariables }> {
  return async (c, next) => {
    const authorization = c.req.header("authorization");
    const stsUrl = c.req.header(StsCallerHeader.StsUrl);
    if (
      authorization === undefined &&
      stsUrl !== undefined &&
      verifySts !== undefined
    ) {
      return admitSts(c, next, verifySts, stsUrl);
    }
    const token = authorization?.match(BEARER_PATTERN)?.[1];
    if (token === undefined) {
      return unauthorized(c);
    }
    const verification = await verifyOidc(token);
    if (verification.verdict === InternalOidcVerdict.Verified) {
      c.set("internalAuth", InternalAuthKind.Oidc);
      await next();
      return;
    }
    if (verification.verdict === InternalOidcVerdict.Unavailable) {
      return emptyResponse(c, HTTP_SERVICE_UNAVAILABLE);
    }
    c.set("internalOidcRejection", verification.reason);
    return unauthorized(c);
  };
}

async function admitSts(
  c: InternalAuthContext,
  next: Next,
  verifySts: InternalStsVerifier,
  stsUrl: string
): Promise<Response | undefined> {
  const verdict = await verifySts({
    audience: c.req.header(StsCallerHeader.Audience),
    stsUrl,
  });
  if (verdict.ok) {
    c.set("internalAuth", InternalAuthKind.Sts);
    await next();
    return;
  }
  c.set("internalStsRejection", verdict.reason);
  if (
    verdict.reason === InternalStsRefusal.StsUnavailable ||
    verdict.reason === InternalStsRefusal.ReplayCacheUnavailable
  ) {
    return emptyResponse(c, HTTP_SERVICE_UNAVAILABLE);
  }
  return unauthorized(c);
}

function unauthorized(c: InternalAuthContext): Response {
  return errorResponse(c, HTTP_UNAUTHORIZED, HttpServiceErrorCode.Unauthorized);
}

const BEARER_PATTERN = /^Bearer (\S+)$/i;
const HTTP_UNAUTHORIZED = 401;
const HTTP_SERVICE_UNAVAILABLE = 503;
