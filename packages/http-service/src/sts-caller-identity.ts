import { randomUUID } from "node:crypto";
import { defaultProvider } from "@aws-sdk/credential-provider-node";
import { formatUrl } from "@aws-sdk/util-format-url";
import {
  assumedRoleArnPrefix,
  callerAssumedRolePrefix,
  STS_CALLER_SIGNATURE_TTL_SECONDS,
  STS_GET_CALLER_IDENTITY_QUERY,
  StsCallerHeader,
} from "@repo/realtime-contract/sts-caller";
import { Hash } from "@smithy/hash-node";
import { SignatureV4 } from "@smithy/signature-v4";
import { z } from "zod";

type CredentialProvider = ReturnType<typeof defaultProvider>;

export type StsCallerSigner = (
  signedHeaders: Readonly<Record<string, string>>
) => Promise<Record<string, string>>;

export function createStsCallerIdentitySigner({
  region,
  credentials = defaultProvider(),
  now = () => new Date(),
}: {
  region: string;
  credentials?: CredentialProvider;
  now?: () => Date;
}): StsCallerSigner {
  const hostname = regionalStsHostname(region);
  const signer = new SignatureV4({
    service: STS_SIGNING_NAME,
    region,
    credentials,
    sha256: Hash.bind(null, "sha256"),
  });
  return async (signedHeaders) => {
    const presigned = await signer.presign(
      {
        method: "GET",
        protocol: "https:",
        hostname,
        path: "/",
        query: {
          ...STS_GET_CALLER_IDENTITY_QUERY,
          [NONCE_PARAM]: randomUUID(),
        },
        headers: { host: hostname, ...signedHeaders },
      },
      {
        expiresIn: STS_CALLER_SIGNATURE_TTL_SECONDS,
        signingDate: now(),
      }
    );
    return { ...signedHeaders, [StsCallerHeader.StsUrl]: formatUrl(presigned) };
  };
}

export const StsCallerRefusal = {
  WrongAudience: "wrong_audience",
  InvalidStsRequest: "invalid_sts_request",
  StsUnavailable: "sts_unavailable",
  StsRefused: "sts_refused",
  WrongRole: "wrong_role",
} as const;
export type StsCallerRefusal =
  (typeof StsCallerRefusal)[keyof typeof StsCallerRefusal];

export type StsCallerVerdict =
  | { ok: true }
  | { ok: false; reason: StsCallerRefusal };

export const STS_REPLAY_TIMEOUT_MS = 3000;

export async function verifyStsCallerIdentity(
  stsUrl: string | null | undefined,
  signedHeaders: Readonly<Record<string, string>>,
  {
    allowedRoleArns,
    stsHostname,
    fetch = globalThis.fetch,
    now = Date.now,
  }: {
    allowedRoleArns: readonly string[];
    stsHostname?: string;
    fetch?: typeof globalThis.fetch;
    now?: () => number;
  }
): Promise<StsCallerVerdict> {
  const url = presignedStsUrl(
    stsUrl,
    Object.keys(signedHeaders),
    stsHostname,
    now()
  );
  if (url === undefined) {
    return refuse(StsCallerRefusal.InvalidStsRequest);
  }
  const arn = await callerArn(url, signedHeaders, fetch);
  if (typeof arn !== "string") {
    return refuse(arn.reason);
  }
  const callerRole = callerAssumedRolePrefix(arn);
  return callerRole !== undefined &&
    allowedRoleArns.some(
      (roleArn) => assumedRoleArnPrefix(roleArn) === callerRole
    )
    ? { ok: true }
    : refuse(StsCallerRefusal.WrongRole);
}

export function regionalStsHostname(region: string): string {
  return `sts.${region}.amazonaws.com`;
}

export function isRegionalStsHostname(hostname: string): boolean {
  return STS_HOST.test(hostname);
}

async function callerArn(
  stsUrl: URL,
  signedHeaders: Readonly<Record<string, string>>,
  fetch: typeof globalThis.fetch
): Promise<string | { reason: StsCallerRefusal }> {
  let response: Response;
  try {
    response = await fetch(stsUrl, {
      method: "GET",
      headers: { accept: "application/json", ...signedHeaders },
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(STS_REPLAY_TIMEOUT_MS),
    });
  } catch {
    return { reason: StsCallerRefusal.StsUnavailable };
  }
  if (!response.ok) {
    await response.body?.cancel();
    return {
      reason:
        response.status >= HTTP_SERVER_ERROR
          ? StsCallerRefusal.StsUnavailable
          : StsCallerRefusal.StsRefused,
    };
  }
  const identity = stsCallerIdentitySchema.safeParse(
    await response.json().catch(() => undefined)
  );
  return identity.success
    ? identity.data.GetCallerIdentityResponse.GetCallerIdentityResult.Arn
    : { reason: StsCallerRefusal.StsRefused };
}

function presignedStsUrl(
  raw: string | null | undefined,
  mustSign: readonly string[],
  stsHostname: string | undefined,
  nowMs: number
): URL | undefined {
  if (typeof raw !== "string" || !URL.canParse(raw)) {
    return;
  }
  const url = new URL(raw);
  const query = url.searchParams;
  const expires = Number(singleParam(query, EXPIRES_PARAM));
  const signed = singleParam(query, SIGNED_HEADERS_PARAM)?.split(";");
  const valid =
    url.protocol === "https:" &&
    url.port === "" &&
    url.username === "" &&
    url.password === "" &&
    (stsHostname === undefined
      ? isRegionalStsHostname(url.hostname)
      : url.hostname === stsHostname) &&
    url.pathname === "/" &&
    Object.entries(STS_GET_CALLER_IDENTITY_QUERY).every(
      ([key, value]) => singleParam(query, key) === value
    ) &&
    Number.isInteger(expires) &&
    expires > 0 &&
    expires <= STS_CALLER_SIGNATURE_TTL_SECONDS &&
    nowMs < (presignExpiresAtMs(query) ?? Number.NEGATIVE_INFINITY) &&
    (amzDateMs(singleParam(query, DATE_PARAM)) ?? Number.POSITIVE_INFINITY) <=
      nowMs + STS_CLOCK_SKEW_MS &&
    signed !== undefined &&
    mustSign.every((header) => signed.includes(header));
  return valid ? url : undefined;
}

function singleParam(query: URLSearchParams, key: string): string | undefined {
  const values = query.getAll(key);
  return values.length === 1 ? values[0] : undefined;
}

function refuse(reason: StsCallerRefusal): StsCallerVerdict {
  return { ok: false, reason };
}

const STS_SIGNING_NAME = "sts";
const STS_HOST = /^sts\.[a-z]{2}(-[a-z]+)+-\d+\.amazonaws\.com$/;
const EXPIRES_PARAM = "X-Amz-Expires";
const SIGNED_HEADERS_PARAM = "X-Amz-SignedHeaders";
const HTTP_SERVER_ERROR = 500;

const stsCallerIdentitySchema = z.object({
  GetCallerIdentityResponse: z.object({
    GetCallerIdentityResult: z.object({ Arn: z.string() }),
  }),
});

export function stsPresignIdentity(
  stsUrl: string
): { signature: string; expiresAtMs: number } | undefined {
  if (!URL.canParse(stsUrl)) {
    return;
  }
  const query = new URL(stsUrl).searchParams;
  const signature = singleParam(query, SIGNATURE_PARAM);
  const expiresAtMs = presignExpiresAtMs(query);
  return signature === undefined ||
    !SIGV4_SIGNATURE.test(signature) ||
    expiresAtMs === undefined
    ? undefined
    : { signature, expiresAtMs };
}

export function amzDateMs(value: string | undefined): number | undefined {
  const match = value === undefined ? null : AMZ_DATE.exec(value);
  if (match === null) {
    return;
  }
  const [, year, month, day, hour, minute, second] = match;
  const ms = Date.parse(`${year}-${month}-${day}T${hour}:${minute}:${second}Z`);
  return Number.isNaN(ms) ? undefined : ms;
}

function presignExpiresAtMs(query: URLSearchParams): number | undefined {
  const signedAtMs = amzDateMs(singleParam(query, DATE_PARAM));
  const expires = Number(singleParam(query, EXPIRES_PARAM));
  return signedAtMs !== undefined && Number.isInteger(expires)
    ? signedAtMs + expires * MS_PER_SECOND
    : undefined;
}

const DATE_PARAM = "X-Amz-Date";
const SIGNATURE_PARAM = "X-Amz-Signature";
const NONCE_PARAM = "X-Closedloop-Nonce";
const AMZ_DATE = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/;
const SIGV4_SIGNATURE = /^[0-9a-f]{64}$/;
const MS_PER_SECOND = 1000;

export const STS_CLOCK_SKEW_MS = 5000;
