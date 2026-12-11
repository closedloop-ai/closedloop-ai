import type {
  ClerkMiddlewareAuth,
  ClerkMiddlewareOptions,
} from "@clerk/nextjs/server";
import { clerkMiddleware } from "@clerk/nextjs/server";
import type { NextMiddleware, NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { isLocalTrustedAuthActive } from "./auth-mode";
import { applyLocalTrustedContentSecurityPolicy } from "./local-trusted-csp";
import { localTrustedRequestRefusal } from "./local-trusted-request-guard";
import { buildLocalTrustedAuth } from "./local-trusted-session";

type AuthMiddlewareHandler = (
  auth: ClerkMiddlewareAuth,
  request: Parameters<NextMiddleware>[0],
  event: Parameters<NextMiddleware>[1]
) => ReturnType<NextMiddleware>;

type AuthMiddlewareOptions =
  | ClerkMiddlewareOptions
  | ((
      request: NextRequest
    ) => ClerkMiddlewareOptions | Promise<ClerkMiddlewareOptions>);

export function authMiddleware(
  handler: AuthMiddlewareHandler,
  options?: AuthMiddlewareOptions,
  rewriteContentSecurityPolicy?: ContentSecurityPolicyRewrite
): NextMiddleware {
  let clerk: NextMiddleware | undefined;
  return (request, event) => {
    let result: ReturnType<NextMiddleware>;
    if (isLocalTrustedAuthActive()) {
      result = runLocalTrusted(handler, options, request, event);
    } else {
      clerk ??= buildClerkMiddleware(handler, options);
      result = clerk(request, event);
    }
    if (!rewriteContentSecurityPolicy) {
      return result;
    }
    return Promise.resolve(result).then((response) => {
      if (response) {
        rewriteHeaders(response, rewriteContentSecurityPolicy);
      }
      return response;
    });
  };
}

function rewriteHeaders(
  response: Response,
  rewrite: ContentSecurityPolicyRewrite
): void {
  for (const header of CSP_RESPONSE_HEADERS) {
    const policy = response.headers.get(header);
    if (policy) {
      response.headers.set(header, rewrite(policy));
    }
  }
}

export type ContentSecurityPolicyRewrite = (policy: string) => string;

const CSP_RESPONSE_HEADERS = [
  "content-security-policy",
  "content-security-policy-report-only",
] as const;

function buildClerkMiddleware(
  handler: AuthMiddlewareHandler,
  options: AuthMiddlewareOptions | undefined
): NextMiddleware {
  if (typeof options === "function") {
    return clerkMiddleware(handler, options);
  }
  return clerkMiddleware(handler, options);
}

async function runLocalTrusted(
  handler: AuthMiddlewareHandler,
  options: AuthMiddlewareOptions | undefined,
  request: NextRequest,
  event: Parameters<NextMiddleware>[1]
): Promise<Response> {
  await new Promise((resolve) => setImmediate(resolve));
  const refusal = localTrustedRequestRefusal(request);
  if (refusal) {
    return new NextResponse(null, {
      status: FORBIDDEN,
      headers: { [LOCAL_TRUSTED_REFUSAL_HEADER]: refusal },
    });
  }
  const response =
    (await handler(localTrustedMiddlewareAuth(), request, event)) ??
    NextResponse.next();
  const resolved =
    typeof options === "function" ? await options(request) : options;
  if (resolved?.contentSecurityPolicy) {
    applyLocalTrustedContentSecurityPolicy(
      response,
      request.headers,
      resolved.contentSecurityPolicy
    );
  }
  return response;
}

function localTrustedMiddlewareAuth(): ClerkMiddlewareAuth {
  const resolve = () => Promise.resolve(buildLocalTrustedAuth());
  return Object.assign(resolve, { protect: resolve });
}

const FORBIDDEN = 403;
export const LOCAL_TRUSTED_REFUSAL_HEADER = "x-local-trusted-refused";
