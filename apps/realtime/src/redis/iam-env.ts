import type { RedisIamConfig } from "@repo/redis-iam";
import { z } from "zod";

const requiredOnceConfigured = (key: string) =>
  z.string({
    error: `${key} is required once REALTIME_REDIS_IAM_CACHE_NAME or REALTIME_REDIS_IAM_USER_ID is set`,
  });

const redisIamSchema = z
  .object({
    REALTIME_REDIS_IAM_CACHE_NAME: requiredOnceConfigured(
      "REALTIME_REDIS_IAM_CACHE_NAME"
    ).refine((name) => name === name.toLowerCase(), {
      message:
        "REALTIME_REDIS_IAM_CACHE_NAME must be lowercase, as ElastiCache stores it",
    }),
    REALTIME_REDIS_IAM_USER_ID: requiredOnceConfigured(
      "REALTIME_REDIS_IAM_USER_ID"
    ),
    AWS_REGION: requiredOnceConfigured("AWS_REGION"),
    REDIS_URL: z.string().refine((url) => url.startsWith("rediss://"), {
      message: "REDIS_URL must be rediss:// when Redis IAM auth is configured",
    }),
  })
  .transform(
    (env): RedisIamConfig => ({
      cacheName: env.REALTIME_REDIS_IAM_CACHE_NAME,
      userId: env.REALTIME_REDIS_IAM_USER_ID,
      region: env.AWS_REGION,
    })
  );

export function redisIamConfigFromEnv(
  env: Readonly<Record<string, unknown>>
): z.ZodSafeParseResult<RedisIamConfig> | undefined {
  if (
    env.REALTIME_REDIS_IAM_CACHE_NAME === undefined &&
    env.REALTIME_REDIS_IAM_USER_ID === undefined
  ) {
    return undefined;
  }
  return redisIamSchema.safeParse(env);
}
