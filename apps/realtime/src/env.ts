import {
  type InternalOidcConfig,
  internalOidcConfigFromEnv,
} from "@repo/http-service/internal-oidc";
import {
  type InternalStsConfig,
  internalStsConfigFromEnv,
} from "@repo/http-service/internal-sts";
import {
  blankAsUndefined,
  type EnvSource,
  EnvValidationError,
  envIssuesFrom,
  exactOriginListSchema,
  type FatalExitDeps,
  loadEnvOrExit,
} from "@repo/observability/boot-env";
import type { RealtimeTokenPublicKeys } from "@repo/realtime-contract/token";
import { parseRealtimeTokenPublicKeys } from "@repo/realtime-contract/token-public-keys";
import type { RedisIamConfig } from "@repo/redis-iam";
import { z } from "zod";
import type { ConnectionCaps } from "./redis/connections";
import { redisIamConfigFromEnv } from "./redis/iam-env";
import {
  ListenerAuth,
  type ListenerConnectionConfig,
  listenerConfigFromEnv,
} from "./signal/listener-config";

export const DEFAULT_REALTIME_PORT = 3040;

export const DEFAULT_DRAIN_WINDOW_MS = 20_000;

export const DEFAULT_MAX_CONNECTIONS_PER_USER = 30;
export const DEFAULT_MAX_CONNECTIONS_PER_ORG = 6000;

export const REALTIME_ENV_INVALID_EVENT = "realtime.env_invalid";

export type RealtimeEnv = {
  port: number;
  tokenPublicKeys: RealtimeTokenPublicKeys;
  redisUrl: string;
  redisIam: RedisIamConfig | undefined;
  allowedOrigins: readonly string[];
  pingTimeoutMs: number | undefined;
  drainWindowMs: number;
  ecsMetadataUri: string | undefined;
  connectionCaps: ConnectionCaps;
  listener: ListenerConnectionConfig | undefined;
  internalOidc: InternalOidcConfig;
  internalSts?: InternalStsConfig;
};

export function parseRealtimeEnv(source: EnvSource): RealtimeEnv {
  const parsed = realtimeEnvSchema.safeParse(source);
  const internalOidc = internalOidcEnvSchema.safeParse(source);
  const internalSts = internalStsEnvSchema.safeParse(source);
  if (!(parsed.success && internalOidc.success && internalSts.success)) {
    throw new EnvValidationError(
      "realtime",
      envIssuesFrom([
        ...(parsed.error?.issues ?? []),
        ...(internalOidc.error?.issues ?? []),
        ...(internalSts.error?.issues ?? []),
      ])
    );
  }
  const env = parsed.data;
  return {
    port: env.REALTIME_PORT,
    tokenPublicKeys: env.REALTIME_TOKEN_PUBLIC_KEYS,
    redisUrl: env.REDIS_URL,
    redisIam: env.redisIam,
    allowedOrigins: env.REALTIME_ALLOWED_ORIGINS,
    pingTimeoutMs: env.REALTIME_PING_TIMEOUT_MS,
    drainWindowMs: env.DRAIN_WINDOW_MS,
    ecsMetadataUri: env.ECS_CONTAINER_METADATA_URI_V4,
    connectionCaps: {
      perUser: env.REALTIME_MAX_CONNECTIONS_PER_USER,
      perOrg: env.REALTIME_MAX_CONNECTIONS_PER_ORG,
    },
    listener: env.listener,
    internalOidc: internalOidc.data,
    ...(internalSts.data === undefined
      ? {}
      : { internalSts: internalSts.data }),
  };
}

export function loadRealtimeEnvOrExit(
  source: EnvSource,
  deps?: FatalExitDeps
): Promise<RealtimeEnv | undefined> {
  return loadEnvOrExit(
    () => parseRealtimeEnv(source),
    {
      message: "Realtime service refused to boot: invalid environment",
      event: REALTIME_ENV_INVALID_EVENT,
    },
    deps
  );
}

const requiredString = (key: string) =>
  z.preprocess(
    blankAsUndefined,
    z.string({ error: `${key} is required and must not be blank` })
  );

const connectionCapSchema = (fallback: number) =>
  z.preprocess(
    blankAsUndefined,
    z.coerce
      .number()
      .int()
      .positive()
      .max(Number.MAX_SAFE_INTEGER)
      .default(fallback)
  );

const MAX_TCP_PORT = 65_535;
const MAX_TIMER_DELAY_MS = 2_147_483_647;

const envSchema = z.object({
  REALTIME_TOKEN_PUBLIC_KEYS: z
    .preprocess(blankAsUndefined, z.string().optional())
    .transform((raw, ctx): RealtimeTokenPublicKeys | undefined => {
      try {
        return parseRealtimeTokenPublicKeys(raw);
      } catch (error) {
        ctx.addIssue({
          code: "custom",
          message:
            error instanceof Error
              ? error.message
              : "REALTIME_TOKEN_PUBLIC_KEYS is invalid",
        });
        return z.NEVER;
      }
    }),
  REDIS_URL: requiredString("REDIS_URL").refine(URL.canParse, {
    message: "REDIS_URL must be a URL",
  }),
  REALTIME_ALLOWED_ORIGINS: exactOriginListSchema("REALTIME_ALLOWED_ORIGINS"),
  REALTIME_PING_TIMEOUT_MS: z.preprocess(
    blankAsUndefined,
    z.coerce.number().int().positive().optional()
  ),
  REALTIME_PORT: z.preprocess(
    blankAsUndefined,
    z.coerce
      .number()
      .int()
      .min(1)
      .max(MAX_TCP_PORT)
      .default(DEFAULT_REALTIME_PORT)
  ),
  DRAIN_WINDOW_MS: z.preprocess(
    blankAsUndefined,
    z.coerce
      .number()
      .int()
      .positive()
      .max(MAX_TIMER_DELAY_MS)
      .default(DEFAULT_DRAIN_WINDOW_MS)
  ),
  REALTIME_MAX_CONNECTIONS_PER_USER: connectionCapSchema(
    DEFAULT_MAX_CONNECTIONS_PER_USER
  ),
  REALTIME_MAX_CONNECTIONS_PER_ORG: connectionCapSchema(
    DEFAULT_MAX_CONNECTIONS_PER_ORG
  ),
  ECS_CONTAINER_METADATA_URI_V4: z.preprocess(
    blankAsUndefined,
    z
      .string()
      .refine(URL.canParse, {
        message: "ECS_CONTAINER_METADATA_URI_V4 must be a URL",
      })
      .optional()
  ),
});

const optionalString = z.preprocess(blankAsUndefined, z.string().optional());

export const listenerEnvSchema = z.object({
  REALTIME_PG_AUTH: z.preprocess(
    blankAsUndefined,
    z
      .enum([ListenerAuth.Password, ListenerAuth.Iam], {
        error: "REALTIME_PG_AUTH must be password or iam",
      })
      .optional()
  ),
  REALTIME_PG_HOST: optionalString,
  REALTIME_PG_PORT: z.preprocess(
    blankAsUndefined,
    z.coerce.number().int().min(1).max(MAX_TCP_PORT).optional()
  ),
  REALTIME_PG_USER: optionalString,
  REALTIME_PG_DATABASE: optionalString,
  REALTIME_PG_PASSWORD: optionalString,
  AWS_REGION: optionalString,
});

const redisIamEnvSchema = z.object({
  REALTIME_REDIS_IAM_CACHE_NAME: optionalString,
  REALTIME_REDIS_IAM_USER_ID: optionalString,
});

const realtimeEnvSchema = envSchema
  .extend(listenerEnvSchema.shape)
  .extend(redisIamEnvSchema.shape)
  .transform((env, ctx) => {
    const tokenPublicKeys = env.REALTIME_TOKEN_PUBLIC_KEYS;
    if (tokenPublicKeys === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["REALTIME_TOKEN_PUBLIC_KEYS"],
        message: "REALTIME_TOKEN_PUBLIC_KEYS is required and must not be blank",
      });
    }
    const listener = listenerConfigFromEnv(env);
    const redisIam = redisIamConfigFromEnv(env);
    if (listener?.success !== false && redisIam?.success !== false) {
      return tokenPublicKeys === undefined
        ? z.NEVER
        : {
            ...env,
            REALTIME_TOKEN_PUBLIC_KEYS: tokenPublicKeys,
            listener: listener?.data,
            redisIam: redisIam?.data,
          };
    }
    for (const issue of [
      ...(listener?.error?.issues ?? []),
      ...(redisIam?.error?.issues ?? []),
    ]) {
      ctx.addIssue({
        code: "custom",
        path: issue.path,
        message: issue.message,
      });
    }
    return z.NEVER;
  });

const internalOidcEnvShape = z.object({
  REALTIME_INTERNAL_OIDC_ISSUER: optionalString,
  REALTIME_INTERNAL_OIDC_AUDIENCE: optionalString,
  REALTIME_INTERNAL_OIDC_OWNER_ID: optionalString,
  REALTIME_INTERNAL_OIDC_PROJECT_ID: optionalString,
  REALTIME_INTERNAL_OIDC_ENVIRONMENT: optionalString,
  ECS_CONTAINER_METADATA_URI_V4: optionalString,
});

const internalOidcEnvSchema = internalOidcEnvShape.transform((env, ctx) => {
  const config = internalOidcConfigFromEnv(env, "REALTIME_INTERNAL_OIDC");
  if (config.success) {
    return config.data;
  }
  for (const issue of config.error.issues) {
    ctx.addIssue({
      code: "custom",
      path: issue.path,
      message: issue.message,
    });
  }
  return z.NEVER;
});

const internalStsEnvSchema = z
  .object({
    REALTIME_INTERNAL_STS_ROLE_ARNS: optionalString,
    AWS_REGION: optionalString,
  })
  .transform((env, ctx) => {
    const config = internalStsConfigFromEnv(env, "REALTIME_INTERNAL_STS");
    if (config.success) {
      return config.data;
    }
    for (const issue of config.error.issues) {
      ctx.addIssue({
        code: "custom",
        path: issue.path,
        message: issue.message,
      });
    }
    return z.NEVER;
  });
