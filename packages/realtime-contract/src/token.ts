import { createPrivateKey, type KeyObject as NodeKeyObject } from "node:crypto";
import {
  base64url,
  type CryptoKey,
  errors,
  type JWTPayload,
  type JWTVerifyOptions,
  jwtVerify,
  type KeyObject,
} from "jose";
import { z } from "zod";
import { RealtimeErrorCode } from "./error-codes";
import { type Grant, grantSchema } from "./grants";
import type { IssuedRealtimeToken } from "./protocol";

export const REALTIME_TOKEN_AUDIENCE = "closedloop-realtime";
export const REALTIME_TOKEN_ISSUER = "closedloop-api";
export const REALTIME_TOKEN_TTL_SECONDS = 600;

export const realtimeTokenClaimsSchema = z.object({
  sub: z.string().min(1),
  org: z.string().min(1),
  grants: z.array(grantSchema),
  exp: z.number().int(),
  iat: z.number().int(),
  jti: z.string().min(1),
  aud: z.literal(REALTIME_TOKEN_AUDIENCE),
  iss: z.literal(REALTIME_TOKEN_ISSUER),
});
export type RealtimeTokenClaims = z.infer<typeof realtimeTokenClaimsSchema>;

export type RealtimeTokenInput = {
  sub: string;
  org: string;
  grants: readonly Grant[];
};

export type RealtimeTokenIssueOptions = { signer: RealtimeTokenSigner };

export type RealtimeTokenVerifyOptions = {
  publicKeys: RealtimeTokenPublicKeys;
};

export class RealtimeTokenError extends Error {
  readonly code:
    | typeof RealtimeErrorCode.Unauthorized
    | typeof RealtimeErrorCode.TokenExpired;

  constructor(
    code:
      | typeof RealtimeErrorCode.Unauthorized
      | typeof RealtimeErrorCode.TokenExpired
  ) {
    super(`Realtime token rejected: ${code}`);
    this.name = "RealtimeTokenError";
    this.code = code;
  }
}

export async function issueRealtimeToken(
  claims: RealtimeTokenInput,
  opts: RealtimeTokenIssueOptions
): Promise<IssuedRealtimeToken> {
  const issuedAt = Math.floor(Date.now() / 1000);
  const expiresAtSeconds = issuedAt + REALTIME_TOKEN_TTL_SECONDS;
  const payload = {
    org: claims.org,
    grants: claims.grants,
    sub: claims.sub,
    aud: REALTIME_TOKEN_AUDIENCE,
    iss: REALTIME_TOKEN_ISSUER,
    iat: issuedAt,
    exp: expiresAtSeconds,
    jti: crypto.randomUUID(),
  };
  const token = await signWithSigner(payload, opts.signer);
  return { token, expiresAt: expiresAtSeconds * 1000 };
}

export async function verifyRealtimeToken(
  token: string,
  opts: RealtimeTokenVerifyOptions
): Promise<RealtimeTokenClaims> {
  const claims = realtimeTokenClaimsSchema.safeParse(
    await verifiedPayload(token, opts)
  );
  if (!claims.success) {
    throw new RealtimeTokenError(RealtimeErrorCode.Unauthorized);
  }
  return claims.data;
}

const UTF8_ENCODER = new TextEncoder();

async function verifiedPayload(
  token: string,
  opts: RealtimeTokenVerifyOptions
): Promise<unknown> {
  try {
    return await verifyRs256TokenByKid(token, opts.publicKeys, {
      audience: REALTIME_TOKEN_AUDIENCE,
      issuer: REALTIME_TOKEN_ISSUER,
    });
  } catch (error) {
    throw new RealtimeTokenError(
      error instanceof errors.JWTExpired
        ? RealtimeErrorCode.TokenExpired
        : RealtimeErrorCode.Unauthorized
    );
  }
}

export const REALTIME_TOKEN_KMS_ALGORITHM = "RS256";

export type RealtimeTokenPublicKey = KeyObject | CryptoKey;

export type RealtimeTokenPublicKeys = ReadonlyMap<
  string,
  RealtimeTokenPublicKey
>;

export type RealtimeTokenSigner = {
  kid: string;
  sign: (signingInput: Uint8Array) => Promise<Uint8Array>;
};

const KMS_KEY_ID_PATTERN =
  "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|mrk-[0-9a-f]{32}";
export const REALTIME_TOKEN_KID = new RegExp(`^(?:${KMS_KEY_ID_PATTERN})$`);
const KMS_KEY_ARN = new RegExp(
  String.raw`^arn:aws[\w-]*:kms:([\w-]+):\d{12}:key/(${KMS_KEY_ID_PATTERN})$`
);

export type RealtimeTokenKmsKey = { arn: string; region: string; kid: string };

export function parseRealtimeTokenKmsKeyArn(
  value: string
): RealtimeTokenKmsKey | undefined {
  const match = KMS_KEY_ARN.exec(value);
  return match ? { arn: value, region: match[1], kid: match[2] } : undefined;
}

export type RealtimeTokenLocalKey = { kid: string; privateKey: NodeKeyObject };

export function parseRealtimeTokenLocalKey(
  value: string
): RealtimeTokenLocalKey | undefined {
  let json: unknown;
  try {
    json = JSON.parse(value);
  } catch {
    return undefined;
  }
  const jwk = z
    .looseObject({
      kty: z.literal("RSA"),
      kid: z.string().regex(REALTIME_TOKEN_KID),
    })
    .safeParse(json);
  if (!jwk.success) {
    return undefined;
  }
  try {
    return {
      kid: jwk.data.kid,
      privateKey: createPrivateKey({ key: jwk.data, format: "jwk" }),
    };
  } catch {
    return undefined;
  }
}

async function signWithSigner(
  payload: object,
  signer: RealtimeTokenSigner
): Promise<string> {
  const header = { alg: REALTIME_TOKEN_KMS_ALGORITHM, kid: signer.kid };
  const signingInput = `${encodeSegment(header)}.${encodeSegment(payload)}`;
  const signature = await signer.sign(UTF8_ENCODER.encode(signingInput));
  return `${signingInput}.${base64url.encode(signature)}`;
}

function encodeSegment(value: object): string {
  return base64url.encode(JSON.stringify(value));
}

export async function verifyRs256TokenByKid(
  token: string,
  publicKeys: RealtimeTokenPublicKeys,
  options: Omit<JWTVerifyOptions, "algorithms">
): Promise<JWTPayload> {
  const { payload } = await jwtVerify(
    token,
    (header) => {
      const key =
        header.kid === undefined ? undefined : publicKeys.get(header.kid);
      if (key === undefined) {
        throw new errors.JWKSNoMatchingKey();
      }
      return key;
    },
    { ...options, algorithms: [REALTIME_TOKEN_KMS_ALGORITHM] }
  );
  return payload;
}

export const LOCAL_INTERNAL_TOKEN_MAX_AGE_SECONDS = 60;
