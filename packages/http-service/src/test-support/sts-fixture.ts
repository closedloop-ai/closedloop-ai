import { StsCallerHeader } from "@repo/realtime-contract/sts-caller";
import { Hash } from "@smithy/hash-node";
import { SignatureV4 } from "@smithy/signature-v4";
import { vi } from "vitest";
import type { StsReplayCache } from "../internal-sts";
import {
  amzDateMs,
  createStsCallerIdentitySigner,
} from "../sts-caller-identity";

export const STS_FIXTURE_CREDENTIALS = {
  accessKeyId: "ASIAFIXTUREEXAMPLE",
  secretAccessKey: "fixture-secret-access-key",
  sessionToken: "fixture-session-token",
};

export const STS_FIXTURE_REGION = "us-east-1";
export const STS_FIXTURE_ROLE_ARN =
  "arn:aws:iam::123456789012:role/ecs/example-stage-api-ecs-task";
export const STS_FIXTURE_CALLER_ARN =
  "arn:aws:sts::123456789012:assumed-role/example-stage-api-ecs-task/0a1b2c3d4e5f";

export function fakeSts(callerArn = STS_FIXTURE_CALLER_ARN) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const replayed = new Headers(init?.headers);
    const query = url.searchParams;
    const signedNames = (query.get("X-Amz-SignedHeaders") ?? "")
      .split(";")
      .filter((name) => name !== "host");
    const headers: Record<string, string> = { host: url.hostname };
    for (const name of signedNames) {
      headers[name] = replayed.get(name) ?? "";
    }
    const region = url.hostname.split(".")[1] ?? "";
    const expected = await new SignatureV4({
      service: "sts",
      region,
      credentials: STS_FIXTURE_CREDENTIALS,
      sha256: Hash.bind(null, "sha256"),
    }).presign(
      {
        method: "GET",
        protocol: "https:",
        hostname: url.hostname,
        path: "/",
        query: Object.fromEntries(
          [...query].filter(([name]) => !name.startsWith(SIGV4_PARAM_PREFIX))
        ),
        headers,
      },
      {
        expiresIn: Number(query.get("X-Amz-Expires")),
        signingDate: new Date(
          amzDateMs(query.get("X-Amz-Date") ?? undefined) ?? Number.NaN
        ),
      }
    );
    const valid =
      query
        .get("X-Amz-Credential")
        ?.startsWith(`${STS_FIXTURE_CREDENTIALS.accessKeyId}/`) &&
      expected.query?.["X-Amz-Signature"] === query.get("X-Amz-Signature");
    return valid
      ? Response.json({
          GetCallerIdentityResponse: {
            GetCallerIdentityResult: {
              Arn: callerArn,
              Account: "123456789012",
              UserId: "AROAFIXTURE:0a1b2c3d4e5f",
            },
          },
        })
      : new Response("<ErrorResponse/>", { status: 403 });
  });
}

export function stsFixtureSigned(
  audience: string,
  region = STS_FIXTURE_REGION
): Promise<Record<string, string>> {
  return createStsCallerIdentitySigner({
    region,
    credentials: () => Promise.resolve(STS_FIXTURE_CREDENTIALS),
  })({ [StsCallerHeader.Audience]: audience });
}

export function rememberingStsReplayCache(): StsReplayCache {
  const claimed = new Set<string>();
  return {
    claim(signature) {
      const fresh = !claimed.has(signature);
      claimed.add(signature);
      return Promise.resolve(fresh);
    },
  };
}

const SIGV4_PARAM_PREFIX = "X-Amz-";
