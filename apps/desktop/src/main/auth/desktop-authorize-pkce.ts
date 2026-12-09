import { createHash, randomBytes as nodeRandomBytes } from "node:crypto";

export const DESKTOP_PKCE_CODE_CHALLENGE_METHOD = "S256" as const;

const PKCE_VERIFIER_BYTES = 32;
const OAUTH_STATE_BYTES = 32;

export type DesktopPkce = {
  codeVerifier: string;
  codeChallenge: string;
  codeChallengeMethod: typeof DESKTOP_PKCE_CODE_CHALLENGE_METHOD;
};

type RandomBytesFn = (size: number) => Buffer;

export function generateDesktopPkce(
  randomBytesImpl: RandomBytesFn = nodeRandomBytes
): DesktopPkce {
  const codeVerifier =
    randomBytesImpl(PKCE_VERIFIER_BYTES).toString("base64url");
  const codeChallenge = createHash("sha256")
    .update(codeVerifier)
    .digest("base64url");
  return {
    codeVerifier,
    codeChallenge,
    codeChallengeMethod: DESKTOP_PKCE_CODE_CHALLENGE_METHOD,
  };
}

export function generateOAuthState(
  randomBytesImpl: RandomBytesFn = nodeRandomBytes
): string {
  return randomBytesImpl(OAUTH_STATE_BYTES).toString("base64url");
}
