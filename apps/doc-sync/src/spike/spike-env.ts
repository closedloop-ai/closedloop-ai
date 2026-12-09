import { blankAsUndefined } from "@repo/observability/boot-env";
import type { RedisIamConfig } from "@repo/redis-iam";
import { z } from "zod";

export const DocSyncSpikeArm = {
  Off: "off",
  OptionA: "a",
  OptionB2: "b2",
} as const;
export type DocSyncSpikeArm =
  (typeof DocSyncSpikeArm)[keyof typeof DocSyncSpikeArm];

export type DocSyncRedisBusConfig = {
  url: string;
  iam?: RedisIamConfig;
};

export type DocSyncOwnerRoutingConfig = {
  region: string;
  targetGroupArns: readonly string[];
};

export type DocSyncSpikeConfig =
  | { arm: typeof DocSyncSpikeArm.Off }
  | { arm: typeof DocSyncSpikeArm.OptionA; redisBus: DocSyncRedisBusConfig }
  | {
      arm: typeof DocSyncSpikeArm.OptionB2;
      ownerRouting: DocSyncOwnerRoutingConfig;
    };

const optionalString = z.preprocess(blankAsUndefined, z.string().optional());

export const spikeEnvSchema = z
  .object({
    DOC_SYNC_SPIKE_ARM: z.preprocess(
      blankAsUndefined,
      z
        .enum([
          DocSyncSpikeArm.Off,
          DocSyncSpikeArm.OptionA,
          DocSyncSpikeArm.OptionB2,
        ])
        .default(DocSyncSpikeArm.Off)
    ),
    DOC_SYNC_REDIS_URL: optionalString,
    DOC_SYNC_REDIS_IAM_CACHE_NAME: optionalString,
    DOC_SYNC_REDIS_IAM_USER_ID: optionalString,
    DOC_SYNC_OWNER_TARGET_GROUP_ARNS: optionalString,
    AWS_REGION: optionalString,
  })
  .transform((env, ctx): DocSyncSpikeConfig => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: "custom", path: [path], message });
    if (env.DOC_SYNC_SPIKE_ARM === DocSyncSpikeArm.OptionA) {
      return optionAConfig(env, issue);
    }
    if (env.DOC_SYNC_SPIKE_ARM === DocSyncSpikeArm.OptionB2) {
      return optionB2Config(env, issue);
    }
    return { arm: DocSyncSpikeArm.Off };
  });

type SpikeEnv = {
  DOC_SYNC_REDIS_URL?: string;
  DOC_SYNC_REDIS_IAM_CACHE_NAME?: string;
  DOC_SYNC_REDIS_IAM_USER_ID?: string;
  DOC_SYNC_OWNER_TARGET_GROUP_ARNS?: string;
  AWS_REGION?: string;
};
type IssueReporter = (path: string, message: string) => void;

function optionAConfig(
  env: SpikeEnv,
  issue: IssueReporter
): DocSyncSpikeConfig {
  const url = env.DOC_SYNC_REDIS_URL;
  if (url === undefined) {
    issue("DOC_SYNC_REDIS_URL", "DOC_SYNC_REDIS_URL is required for arm a");
    return z.NEVER;
  }
  const cacheName = env.DOC_SYNC_REDIS_IAM_CACHE_NAME;
  const userId = env.DOC_SYNC_REDIS_IAM_USER_ID;
  if (cacheName === undefined && userId === undefined) {
    return { arm: DocSyncSpikeArm.OptionA, redisBus: { url } };
  }
  const missing = [
    ["DOC_SYNC_REDIS_IAM_CACHE_NAME", cacheName],
    ["DOC_SYNC_REDIS_IAM_USER_ID", userId],
    ["AWS_REGION", env.AWS_REGION],
  ].filter(([, value]) => value === undefined);
  for (const [key] of missing) {
    issue(key ?? "", `${key} is required once Redis IAM auth is configured`);
  }
  if (!url.startsWith("rediss://")) {
    issue(
      "DOC_SYNC_REDIS_URL",
      "DOC_SYNC_REDIS_URL must be rediss:// when Redis IAM auth is configured"
    );
  }
  if (
    missing.length > 0 ||
    !url.startsWith("rediss://") ||
    cacheName === undefined ||
    userId === undefined ||
    env.AWS_REGION === undefined
  ) {
    return z.NEVER;
  }
  return {
    arm: DocSyncSpikeArm.OptionA,
    redisBus: {
      url,
      iam: { cacheName, userId, region: env.AWS_REGION },
    },
  };
}

function optionB2Config(
  env: SpikeEnv,
  issue: IssueReporter
): DocSyncSpikeConfig {
  const targetGroupArns = (env.DOC_SYNC_OWNER_TARGET_GROUP_ARNS ?? "")
    .split(",")
    .map((arn) => arn.trim())
    .filter((arn) => arn !== "");
  if (targetGroupArns.length === 0) {
    issue(
      "DOC_SYNC_OWNER_TARGET_GROUP_ARNS",
      "DOC_SYNC_OWNER_TARGET_GROUP_ARNS is required for arm b2"
    );
  }
  if (env.AWS_REGION === undefined) {
    issue("AWS_REGION", "AWS_REGION is required for arm b2");
  }
  if (targetGroupArns.length === 0 || env.AWS_REGION === undefined) {
    return z.NEVER;
  }
  return {
    arm: DocSyncSpikeArm.OptionB2,
    ownerRouting: { region: env.AWS_REGION, targetGroupArns },
  };
}
