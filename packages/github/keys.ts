import { createEnv } from "@t3-oss/env-nextjs";
import { z } from "zod";

const OWNER_REPO_REGEX = /^[^/]+\/[^/]+$/;

export const keys = () =>
  createEnv({
    emptyStringAsUndefined: true,
    server: {
      GITHUB_APP_ID: z.string().min(1),
      GITHUB_APP_PRIVATE_KEY: z.string().min(1),
      GITHUB_APP_WEBHOOK_SECRET: z.string().min(1),
      GITHUB_APP_DISPATCH_REPO: z.string().regex(OWNER_REPO_REGEX),
      WEBAPP_ENV: z.enum(["local", "stage", "prod"]).default("stage"),
    },
    runtimeEnv: {
      GITHUB_APP_ID: process.env.GITHUB_APP_ID,
      GITHUB_APP_PRIVATE_KEY: process.env.GITHUB_APP_PRIVATE_KEY,
      GITHUB_APP_WEBHOOK_SECRET: process.env.GITHUB_APP_WEBHOOK_SECRET,
      GITHUB_APP_DISPATCH_REPO: process.env.GITHUB_APP_DISPATCH_REPO,
      WEBAPP_ENV: process.env.WEBAPP_ENV,
    },
  });

export const clientKeys = () =>
  createEnv({
    emptyStringAsUndefined: true,
    client: {
      NEXT_PUBLIC_GITHUB_APP_SLUG: z.string().min(1).optional(),
    },
    runtimeEnv: {
      NEXT_PUBLIC_GITHUB_APP_SLUG: process.env.NEXT_PUBLIC_GITHUB_APP_SLUG,
    },
  });

export const webhookSecretKeys = () =>
  createEnv({
    emptyStringAsUndefined: true,
    server: {
      GITHUB_APP_WEBHOOK_SECRET: z.string().min(1),
    },
    runtimeEnv: {
      GITHUB_APP_WEBHOOK_SECRET: process.env.GITHUB_APP_WEBHOOK_SECRET,
    },
  });
