import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import {
  GITHUB_CLERK_LINK_PATH,
  GITHUB_RESUME_INSTALLATION_ID_PARAM,
} from "@repo/api/src/types/github-clerk-link";
import {
  GitHubConnectReturnStatus,
  type GitHubErrorCode,
} from "@repo/api/src/types/github-status";
import { z } from "zod";
import { getCompatibleGitHubReturnPath } from "@/app/api/integrations/github/github-return-path";
import { env } from "@/env";

export const GITHUB_OAUTH_STATE_COOKIE = "github_oauth_state";
export const GITHUB_OAUTH_RETURN_TO_COOKIE = "github_oauth_return_to";
export const GITHUB_OAUTH_RETURN_TO_COOKIE_PATH = "/api/integrations/github";

const GITHUB_OAUTH_RETURN_TO_COOKIE_VERSION = 1;
const GITHUB_OAUTH_RETURN_TO_COOKIE_MAX_AGE_MS = 10 * 60 * 1000;
const GITHUB_OAUTH_RETURN_TO_STATE_HASH_PREFIX = "github_oauth_return_to:v1:";
const NUMERIC_INSTALLATION_ID_PATTERN = /^\d{1,20}$/u;
const returnToPayloadSchema = z
  .object({
    v: z.literal(GITHUB_OAUTH_RETURN_TO_COOKIE_VERSION),
    returnTo: z.string(),
    stateHash: z.string(),
    issuedAt: z.number().int().refine(Number.isSafeInteger),
  })
  .strict();
type ReturnToPayload = z.infer<typeof returnToPayloadSchema>;

export function timingSafeCompare(a: string, b: string): boolean {
  const bufferA = Buffer.from(a, "utf8");
  const bufferB = Buffer.from(b, "utf8");

  if (bufferA.length !== bufferB.length) {
    return false;
  }

  return timingSafeEqual(bufferA, bufferB);
}

export function createGitHubOAuthReturnToCookie(input: {
  issuedAt: number;
  returnTo: string;
  state: string;
}): string {
  const payload = {
    v: GITHUB_OAUTH_RETURN_TO_COOKIE_VERSION,
    returnTo: input.returnTo,
    stateHash: stateHash(input.state),
    issuedAt: input.issuedAt,
  } satisfies { v: 1; returnTo: string; stateHash: string; issuedAt: number };
  const payloadB64 = base64UrlEncode(JSON.stringify(payload));
  const macB64 = hmacReturnPayload(input.state, payload);
  return `v1.${payloadB64}.${macB64}`;
}

export function verifyGitHubOAuthReturnToCookie(input: {
  cookieValue: string | undefined;
  now: number;
  state: string;
}): string | null {
  const parsed = parseReturnToCookie(input.cookieValue);
  if (!parsed) {
    return null;
  }
  if (
    input.now - parsed.payload.issuedAt < 0 ||
    input.now - parsed.payload.issuedAt >
      GITHUB_OAUTH_RETURN_TO_COOKIE_MAX_AGE_MS
  ) {
    return null;
  }
  if (!timingSafeCompare(parsed.payload.stateHash, stateHash(input.state))) {
    return null;
  }
  if (
    !timingSafeCompare(
      parsed.mac,
      hmacReturnPayload(input.state, parsed.payload)
    )
  ) {
    return null;
  }
  return getCompatibleGitHubReturnPath(parsed.payload.returnTo);
}

export function getErrorRedirectUrl(
  errorCode: GitHubErrorCode,
  returnTo?: string
): string {
  const base = returnTo ?? "/settings";
  const url = new URL(base, env.NEXT_PUBLIC_APP_URL);
  url.searchParams.set("github", GitHubConnectReturnStatus.Error);
  url.searchParams.set("code", errorCode);
  return url.toString();
}

export function getGitHubLinkRedirectUrl(
  installationId: string,
  returnTo?: string
): string {
  const url = new URL(GITHUB_CLERK_LINK_PATH, env.NEXT_PUBLIC_APP_URL);
  if (returnTo) {
    url.searchParams.set("returnTo", returnTo);
  }
  if (NUMERIC_INSTALLATION_ID_PATTERN.test(installationId)) {
    url.searchParams.set(GITHUB_RESUME_INSTALLATION_ID_PARAM, installationId);
  }
  return url.toString();
}

export function getSuccessRedirectUrl(returnTo?: string): string {
  const base = returnTo ?? "/settings";
  const url = new URL(base, env.NEXT_PUBLIC_APP_URL);
  url.searchParams.set("github", GitHubConnectReturnStatus.Connected);
  return url.toString();
}

export function getRequiresConfirmationRedirectUrl(input: {
  priorAccountId: string;
  priorAccountLogin: string;
  newAccountId: string;
  newAccountLogin: string;
  newInstallationId: string;
}): string {
  const params = new URLSearchParams({
    github: "requires_confirmation",
    priorAccountId: input.priorAccountId,
    priorAccountLogin: input.priorAccountLogin,
    newAccountId: input.newAccountId,
    newAccountLogin: input.newAccountLogin,
    newInstallationId: input.newInstallationId,
  });
  return `${env.NEXT_PUBLIC_APP_URL}/settings?${params.toString()}`;
}

function parseReturnToCookie(value: string | undefined): {
  mac: string;
  payload: ReturnToPayload;
} | null {
  if (!value) {
    return null;
  }
  const [version, payloadB64, mac, ...extra] = value.split(".");
  if (version !== "v1" || !payloadB64 || !mac || extra.length > 0) {
    return null;
  }
  try {
    const raw = JSON.parse(base64UrlDecode(payloadB64));
    const parsed = returnToPayloadSchema.safeParse(raw);
    if (!parsed.success) {
      return null;
    }
    return { mac, payload: parsed.data };
  } catch {
    return null;
  }
}

function hmacReturnPayload(state: string, payload: ReturnToPayload): string {
  const canonical = `v=1\nreturnTo=${payload.returnTo}\nstateHash=${payload.stateHash}\nissuedAt=${payload.issuedAt}`;
  return createHmac("sha256", state).update(canonical).digest("base64url");
}

function stateHash(state: string): string {
  return createHash("sha256")
    .update(`${GITHUB_OAUTH_RETURN_TO_STATE_HASH_PREFIX}${state}`)
    .digest("base64url");
}

function base64UrlEncode(value: string): string {
  return Buffer.from(value, "utf8").toString("base64url");
}

function base64UrlDecode(value: string): string {
  return Buffer.from(value, "base64url").toString("utf8");
}
