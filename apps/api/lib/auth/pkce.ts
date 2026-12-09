import { createHash, timingSafeEqual } from "node:crypto";

export const PKCE_CODE_CHALLENGE_METHOD = "S256" as const;
export type PkceCodeChallengeMethod = typeof PKCE_CODE_CHALLENGE_METHOD;

const CODE_VERIFIER_RE = /^[A-Za-z0-9\-._~]{43,128}$/;

const S256_CHALLENGE_RE = /^[A-Za-z0-9\-_]{43}$/;

export function isSupportedPkceMethod(
  method: string
): method is PkceCodeChallengeMethod {
  return method === PKCE_CODE_CHALLENGE_METHOD;
}

export function isValidS256CodeChallenge(challenge: string): boolean {
  return S256_CHALLENGE_RE.test(challenge);
}

export function verifyPkceS256(
  codeVerifier: string,
  codeChallenge: string
): boolean {
  if (!CODE_VERIFIER_RE.test(codeVerifier)) {
    return false;
  }
  const computed = createHash("sha256")
    .update(codeVerifier)
    .digest("base64url");
  if (computed.length !== codeChallenge.length) {
    return false;
  }
  return timingSafeEqual(Buffer.from(computed), Buffer.from(codeChallenge));
}
