import { generateKeyPairSync, type KeyObject } from "node:crypto";
import { InternalOidcVerdict } from "@repo/http-service/internal-oidc";
import { LOCAL_INTERNAL_TOKEN_MAX_AGE_SECONDS } from "@repo/realtime-contract/token";
import { SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import {
  createLocalInternalVerifier,
  LOCAL_INTERNAL_TOKEN_CLOCK_TOLERANCE_SECONDS,
} from "../http/internal-local-key";

const KID = "3f2e1d0c-9b8a-4f7e-8d6c-5b4a39281706";
const OTHER_KID = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const AUDIENCE = "http://doc-sync:3050/internal";
const KEY_PAIR = generateKeyPairSync("rsa", { modulusLength: 2048 });
const OTHER_KEY_PAIR = generateKeyPairSync("rsa", { modulusLength: 2048 });

const verify = createLocalInternalVerifier(
  new Map([[KID, KEY_PAIR.publicKey]]),
  AUDIENCE
);

type TokenOptions = {
  alg?: string;
  kid?: string;
  aud?: string;
  iat?: number;
  exp?: number;
  key?: KeyObject;
};

function token({
  alg = "RS256",
  kid = KID,
  aud = AUDIENCE,
  iat = 0,
  exp = LOCAL_INTERNAL_TOKEN_MAX_AGE_SECONDS,
  key = KEY_PAIR.privateKey,
}: TokenOptions = {}): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT()
    .setProtectedHeader({ alg, kid })
    .setAudience(aud)
    .setIssuedAt(now + iat)
    .setExpirationTime(now + exp)
    .sign(key);
}

describe("createLocalInternalVerifier", () => {
  it("verifies a token signed by the key its kid names, for the audience", async () => {
    await expect(verify(await token())).resolves.toEqual({
      verdict: InternalOidcVerdict.Verified,
    });
  });

  it("verifies a token whose iat is ahead of this clock by less than the clock tolerance", async () => {
    const ahead = LOCAL_INTERNAL_TOKEN_CLOCK_TOLERANCE_SECONDS - 1;

    await expect(
      verify(
        await token({
          iat: ahead,
          exp: ahead + LOCAL_INTERNAL_TOKEN_MAX_AGE_SECONDS,
        })
      )
    ).resolves.toEqual({ verdict: InternalOidcVerdict.Verified });
  });

  it.each<[string, TokenOptions, string]>([
    [
      "an algorithm other than RS256",
      { alg: "RS512" },
      "ERR_JOSE_ALG_NOT_ALLOWED",
    ],
    ["an unknown kid", { kid: OTHER_KID }, "ERR_JWKS_NO_MATCHING_KEY"],
    [
      "another key under the known kid",
      { key: OTHER_KEY_PAIR.privateKey },
      "ERR_JWS_SIGNATURE_VERIFICATION_FAILED",
    ],
    ["another audience", { aud: "https://vercel.com/team" }, "aud"],
    [
      "an exp past by more than the clock tolerance",
      { iat: -30, exp: -1 - LOCAL_INTERNAL_TOKEN_CLOCK_TOLERANCE_SECONDS },
      "exp",
    ],
    [
      "an iat far in the future, though exp - iat is within the lifetime",
      { iat: 3600, exp: 3600 + LOCAL_INTERNAL_TOKEN_MAX_AGE_SECONDS },
      "iat",
    ],
    [
      "an unexpired exp further than the token lifetime from iat",
      { exp: LOCAL_INTERNAL_TOKEN_MAX_AGE_SECONDS * 2 },
      "exp",
    ],
  ])(
    "rejects %s, naming the claim or error code",
    async (_case, options, reason) => {
      await expect(verify(await token(options))).resolves.toEqual({
        verdict: InternalOidcVerdict.Rejected,
        reason,
      });
    }
  );
});
