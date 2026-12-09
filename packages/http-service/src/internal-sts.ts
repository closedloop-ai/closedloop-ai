import {
  assumedRoleArnPrefix,
  StsCallerHeader,
} from "@repo/realtime-contract/sts-caller";
import { z } from "zod";
import {
  isRegionalStsHostname,
  regionalStsHostname,
  STS_CLOCK_SKEW_MS,
  StsCallerRefusal,
  stsPresignIdentity,
  verifyStsCallerIdentity,
} from "./sts-caller-identity";

export type InternalStsConfig = {
  allowedRoleArns: readonly string[];
  region: string;
};

export type InternalStsVerifier = (presented: {
  audience: string | undefined;
  stsUrl: string;
}) => Promise<InternalStsVerdict>;

export function internalStsConfigFromEnv(
  env: Readonly<Record<string, unknown>>,
  keyPrefix: string
): z.ZodSafeParseResult<InternalStsConfig | undefined> {
  const key = `${keyPrefix}_ROLE_ARNS`;
  return z
    .object({
      [key]: z.string().optional(),
      AWS_REGION: z.string().optional(),
    })
    .transform((values, ctx): InternalStsConfig | undefined => {
      const raw = values[key];
      if (raw === undefined) {
        return;
      }
      const allowedRoleArns = raw.split(",").map((entry) => entry.trim());
      if (
        !allowedRoleArns.every((arn) => assumedRoleArnPrefix(arn) !== undefined)
      ) {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: `${key} must be a comma-separated list of IAM role ARNs`,
        });
      }
      const region = values.AWS_REGION;
      if (
        region === undefined ||
        !isRegionalStsHostname(regionalStsHostname(region))
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["AWS_REGION"],
          message: `AWS_REGION must be an AWS region when ${key} is set`,
        });
        return z.NEVER;
      }
      return { allowedRoleArns, region };
    })
    .safeParse(env);
}

export function createInternalStsVerifier(
  config: InternalStsConfig,
  {
    audience,
    replayCache,
    fetch,
    now = Date.now,
  }: {
    audience: string;
    replayCache: StsReplayCache;
    fetch?: typeof globalThis.fetch;
    now?: () => number;
  }
): InternalStsVerifier {
  const stsHostname = regionalStsHostname(config.region);
  return async (presented) => {
    if (presented.audience !== audience) {
      return refuse(InternalStsRefusal.WrongAudience);
    }
    const presign = stsPresignIdentity(presented.stsUrl);
    if (presign === undefined) {
      return refuse(InternalStsRefusal.InvalidStsRequest);
    }
    const verdict = await verifyStsCallerIdentity(
      presented.stsUrl,
      { [StsCallerHeader.Audience]: audience },
      { allowedRoleArns: config.allowedRoleArns, stsHostname, fetch, now }
    );
    if (!verdict.ok) {
      return verdict;
    }
    const remainingMs = presign.expiresAtMs - now();
    if (remainingMs <= 0) {
      return refuse(InternalStsRefusal.InvalidStsRequest);
    }
    return await claim(
      replayCache,
      presign.signature,
      remainingMs + STS_CLOCK_SKEW_MS
    );
  };
}

async function claim(
  replayCache: StsReplayCache,
  signature: string,
  ttlMs: number
): Promise<InternalStsVerdict> {
  try {
    return (await replayCache.claim(signature, ttlMs))
      ? { ok: true }
      : refuse(InternalStsRefusal.Replayed);
  } catch {
    return refuse(InternalStsRefusal.ReplayCacheUnavailable);
  }
}

function refuse(reason: InternalStsRefusal): InternalStsVerdict {
  return { ok: false, reason };
}

export type StsReplayCache = {
  claim(signature: string, ttlMs: number): Promise<boolean>;
};

export const InternalStsRefusal = {
  ...StsCallerRefusal,
  Replayed: "replayed",
  ReplayCacheUnavailable: "replay_cache_unavailable",
} as const;
export type InternalStsRefusal =
  (typeof InternalStsRefusal)[keyof typeof InternalStsRefusal];

export type InternalStsVerdict =
  | { ok: true }
  | { ok: false; reason: InternalStsRefusal };
