import { keys as ai } from "@repo/ai/keys";
import { keys as analytics } from "@repo/analytics/keys";
import { keys as auth } from "@repo/auth/keys";
import { keys as database } from "@repo/database/keys";
import { keys as email } from "@repo/email/keys";
import { keys as google } from "@repo/google/keys";
import { keys as linear } from "@repo/linear/keys";
import { keys as core } from "@repo/next-config/keys";
import { keys as observability } from "@repo/observability/keys";
import { keys as pensero } from "@repo/pensero/keys";
import { isRealtimeOnlyOidcAudience } from "@repo/realtime-contract/internal";
import { realtimeServiceUrlSchema } from "@repo/realtime-contract/protocol";
import { assumedRoleArnPrefix } from "@repo/realtime-contract/sts-caller";
import {
  parseRealtimeTokenKmsKeyArn,
  parseRealtimeTokenLocalKey,
  type RealtimeTokenKmsKey,
  type RealtimeTokenLocalKey,
} from "@repo/realtime-contract/token";
import { createEnv } from "@t3-oss/env-nextjs";
import { z } from "zod";
import { DesktopOtlpDeploymentEnvironment } from "@/lib/desktop-otlp-deployment-environment";

const HTTP_PROTOCOL = /^https?$/;
const HTTPS_PROTOCOL = /^https$/;
const IAM_ROLE_ARN = /^arn:aws[\w-]*:iam::\d{12}:role\/.+$/;
const VERCEL_PRODUCTION_ENV = "production";

const coreEnv = core();

export const env = createEnv({
  emptyStringAsUndefined: true,
  extends: [
    ai(),
    auth(),
    analytics(),
    coreEnv,
    database(),
    email(),
    google(),
    linear(),
    observability(),
    pensero(),
  ],
  server: {
    DESKTOP_INTERNAL_RING_TARGETS: z.string().optional(),
    DESKTOP_INTERNAL_RING_ORGANIZATIONS: z.string().optional(),
    DESKTOP_OTLP_POSTHOG_TOKEN: z.string().startsWith("phc_").optional(),
    DESKTOP_OTLP_DEPLOYMENT_ENVIRONMENT: z
      .enum(Object.values(DesktopOtlpDeploymentEnvironment))
      .optional(),
    /**
     * ISS-14431: the relay-host Collector ingress the desktop OTLP route also
     * forwards every accepted batch to. Unset, the route forwards nothing there
     * and answers as before.
     */
    DESKTOP_OTLP_COLLECTOR_URL: z.url({ protocol: HTTPS_PROTOCOL }).optional(),
    /**
     * ISS-14431: the audience of the Vercel OIDC token the route sends to the
     * Collector ingress, whose load balancer checks it. Never Vercel's default
     * audience, which AWS STS trusts.
     */
    DESKTOP_OTLP_COLLECTOR_OIDC_AUDIENCE: z
      .string()
      .min(1)
      .refine(isRealtimeOnlyOidcAudience, {
        message:
          "DESKTOP_OTLP_COLLECTOR_OIDC_AUDIENCE must not be Vercel's default audience",
      })
      .optional(),
    INTERNAL_API_SECRET: z.string().min(1).optional(),
    REALTIME_TOKEN_LOCAL_PRIVATE_KEY: localPrivateKeySchema(
      "REALTIME_TOKEN_LOCAL_PRIVATE_KEY"
    ),
    REALTIME_TOKEN_KMS_KEY_ID: z
      .string()
      .transform((value, ctx): RealtimeTokenKmsKey => {
        const key = parseRealtimeTokenKmsKeyArn(value);
        if (key) {
          return key;
        }
        ctx.addIssue({
          code: "custom",
          message:
            "REALTIME_TOKEN_KMS_KEY_ID must be a KMS key ARN (arn:aws:kms:<region>:<account>:key/<key-id>)",
        });
        return z.NEVER;
      })
      .optional(),
    REALTIME_TOKEN_SIGNER_ROLE_ARN: z
      .string()
      .regex(IAM_ROLE_ARN, {
        message: "REALTIME_TOKEN_SIGNER_ROLE_ARN must be an IAM role ARN",
      })
      .optional(),
    DOC_SYNC_CALLBACK_ROLE_ARN: z
      .string()
      .refine((roleArn) => assumedRoleArnPrefix(roleArn) !== undefined, {
        message: "DOC_SYNC_CALLBACK_ROLE_ARN must be an IAM role ARN",
      })
      .optional(),
    REALTIME_INTERNAL_URL: z.url({ protocol: HTTP_PROTOCOL }).optional(),
    REALTIME_INTERNAL_OIDC_AUDIENCE: z
      .string()
      .min(1)
      .refine(isRealtimeOnlyOidcAudience, {
        message:
          "REALTIME_INTERNAL_OIDC_AUDIENCE must not be Vercel's default audience",
      })
      .optional(),
    REALTIME_PUBLIC_URL: realtimeServiceUrlSchema.optional(),
    DOC_SYNC_PUBLIC_URL: realtimeServiceUrlSchema.optional(),
    DOC_SYNC_INTERNAL_URL: z.url({ protocol: HTTP_PROTOCOL }).optional(),
    DOC_SYNC_INTERNAL_OIDC_AUDIENCE: z
      .string()
      .min(1)
      .refine(isRealtimeOnlyOidcAudience, {
        message:
          "DOC_SYNC_INTERNAL_OIDC_AUDIENCE must not be Vercel's default audience",
      })
      .optional(),
    DOC_SYNC_OWNER_ROUTING: z.stringbool().optional(),
    DOC_SYNC_INTERNAL_LOCAL_PRIVATE_KEY: localPrivateKeySchema(
      "DOC_SYNC_INTERNAL_LOCAL_PRIVATE_KEY"
    ),
    SLACK_BOT_TOKEN: z.string().optional(),
    SLACK_SIGNING_SECRET: z.string().optional(),
  },
  client: {},
  createFinalSchema: (shape) =>
    z
      .object(shape)
      .superRefine(requireRealtimeTokenKmsPair)
      .superRefine(refuseLocalTokenKeyOutsideDevAndE2e),
  runtimeEnv: {
    DESKTOP_INTERNAL_RING_ORGANIZATIONS:
      process.env.DESKTOP_INTERNAL_RING_ORGANIZATIONS,
    DESKTOP_INTERNAL_RING_TARGETS: process.env.DESKTOP_INTERNAL_RING_TARGETS,
    DESKTOP_OTLP_COLLECTOR_OIDC_AUDIENCE:
      process.env.DESKTOP_OTLP_COLLECTOR_OIDC_AUDIENCE,
    DESKTOP_OTLP_COLLECTOR_URL: process.env.DESKTOP_OTLP_COLLECTOR_URL,
    DESKTOP_OTLP_DEPLOYMENT_ENVIRONMENT:
      process.env.DESKTOP_OTLP_DEPLOYMENT_ENVIRONMENT,
    DESKTOP_OTLP_POSTHOG_TOKEN: process.env.DESKTOP_OTLP_POSTHOG_TOKEN,
    DOC_SYNC_CALLBACK_ROLE_ARN: process.env.DOC_SYNC_CALLBACK_ROLE_ARN,
    DOC_SYNC_INTERNAL_LOCAL_PRIVATE_KEY:
      process.env.DOC_SYNC_INTERNAL_LOCAL_PRIVATE_KEY,
    DOC_SYNC_INTERNAL_OIDC_AUDIENCE:
      process.env.DOC_SYNC_INTERNAL_OIDC_AUDIENCE,
    DOC_SYNC_INTERNAL_URL: process.env.DOC_SYNC_INTERNAL_URL,
    DOC_SYNC_OWNER_ROUTING: process.env.DOC_SYNC_OWNER_ROUTING,
    DOC_SYNC_PUBLIC_URL: process.env.DOC_SYNC_PUBLIC_URL,
    INTERNAL_API_SECRET: process.env.INTERNAL_API_SECRET,
    REALTIME_INTERNAL_OIDC_AUDIENCE:
      process.env.REALTIME_INTERNAL_OIDC_AUDIENCE,
    REALTIME_INTERNAL_URL: process.env.REALTIME_INTERNAL_URL,
    REALTIME_PUBLIC_URL: process.env.REALTIME_PUBLIC_URL,
    REALTIME_TOKEN_KMS_KEY_ID: process.env.REALTIME_TOKEN_KMS_KEY_ID,
    REALTIME_TOKEN_LOCAL_PRIVATE_KEY:
      process.env.REALTIME_TOKEN_LOCAL_PRIVATE_KEY,
    REALTIME_TOKEN_SIGNER_ROLE_ARN: process.env.REALTIME_TOKEN_SIGNER_ROLE_ARN,
    SLACK_BOT_TOKEN: process.env.SLACK_BOT_TOKEN,
    SLACK_SIGNING_SECRET: process.env.SLACK_SIGNING_SECRET,
  },
});

function requireRealtimeTokenKmsPair(
  values: {
    REALTIME_TOKEN_KMS_KEY_ID?: RealtimeTokenKmsKey;
    REALTIME_TOKEN_SIGNER_ROLE_ARN?: string;
  },
  ctx: z.RefinementCtx
): void {
  const hasKey = values.REALTIME_TOKEN_KMS_KEY_ID !== undefined;
  const hasRole = values.REALTIME_TOKEN_SIGNER_ROLE_ARN !== undefined;
  if (hasKey && !hasRole) {
    ctx.addIssue({
      code: "custom",
      path: ["REALTIME_TOKEN_SIGNER_ROLE_ARN"],
      message:
        "REALTIME_TOKEN_SIGNER_ROLE_ARN is required when REALTIME_TOKEN_KMS_KEY_ID is set",
    });
  }
  if (hasRole && !hasKey) {
    ctx.addIssue({
      code: "custom",
      path: ["REALTIME_TOKEN_KMS_KEY_ID"],
      message:
        "REALTIME_TOKEN_KMS_KEY_ID is required when REALTIME_TOKEN_SIGNER_ROLE_ARN is set",
    });
  }
}

function refuseLocalTokenKeyOutsideDevAndE2e(
  values: {
    REALTIME_TOKEN_LOCAL_PRIVATE_KEY?: RealtimeTokenLocalKey;
    DOC_SYNC_INTERNAL_LOCAL_PRIVATE_KEY?: RealtimeTokenLocalKey;
  },
  ctx: z.RefinementCtx
): void {
  if (!(coreEnv.VERCEL_ENV === VERCEL_PRODUCTION_ENV || runsOnEcs())) {
    return;
  }
  if (values.REALTIME_TOKEN_LOCAL_PRIVATE_KEY !== undefined) {
    ctx.addIssue({
      code: "custom",
      path: ["REALTIME_TOKEN_LOCAL_PRIVATE_KEY"],
      message:
        "REALTIME_TOKEN_LOCAL_PRIVATE_KEY is refused on Vercel production and on ECS; it signs realtime tokens in local dev and e2e only",
    });
  }
  if (values.DOC_SYNC_INTERNAL_LOCAL_PRIVATE_KEY !== undefined) {
    ctx.addIssue({
      code: "custom",
      path: ["DOC_SYNC_INTERNAL_LOCAL_PRIVATE_KEY"],
      message:
        "DOC_SYNC_INTERNAL_LOCAL_PRIVATE_KEY is refused on Vercel production and on ECS; it signs doc-sync internal calls in test stacks only",
    });
  }
}

function localPrivateKeySchema(key: string) {
  return z
    .string()
    .transform((value, ctx): RealtimeTokenLocalKey => {
      const parsed = parseRealtimeTokenLocalKey(value);
      if (parsed) {
        return parsed;
      }
      ctx.addIssue({
        code: "custom",
        message: `${key} must be an RSA private JWK whose kid is a bare KMS key ID`,
      });
      return z.NEVER;
    })
    .optional();
}

export function runsOnEcs(): boolean {
  return Boolean(process.env.ECS_CONTAINER_METADATA_URI_V4);
}
