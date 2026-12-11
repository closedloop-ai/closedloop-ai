import { createEnv } from "@t3-oss/env-nextjs";
import { z } from "zod";

const RUNNER_JWT_MIN_SECRET_LENGTH = 32;
const RUNNER_JWT_MIN_UNIQUE_CHARS = 8;

type AppType = "app" | "web" | "api";

const ENV_SUFFIXES = ["stage", "prod"] as const;

function getCurrentAppType(): AppType | null {
  const branchUrl = process.env.VERCEL_BRANCH_URL?.toLowerCase();
  const vercelUrl = process.env.VERCEL_URL?.toLowerCase();
  const productionUrl =
    process.env.VERCEL_PROJECT_PRODUCTION_URL?.toLowerCase();

  const urlToCheck = branchUrl ?? vercelUrl ?? productionUrl;
  if (!urlToCheck) {
    return null;
  }

  const appTypes: AppType[] = ["app", "web", "api"];
  for (const appType of appTypes) {
    for (const suffix of ENV_SUFFIXES) {
      if (urlToCheck.startsWith(`${appType}-${suffix}`)) {
        return appType;
      }
    }
  }
  return null;
}

function getCurrentEnvSuffix(): string | null {
  const branchUrl = process.env.VERCEL_BRANCH_URL?.toLowerCase();
  const vercelUrl = process.env.VERCEL_URL?.toLowerCase();
  const productionUrl =
    process.env.VERCEL_PROJECT_PRODUCTION_URL?.toLowerCase();

  const urlToCheck = branchUrl ?? vercelUrl ?? productionUrl;
  if (!urlToCheck) {
    return null;
  }

  for (const suffix of ENV_SUFFIXES) {
    if (urlToCheck.includes(`-${suffix}`)) {
      return suffix;
    }
  }
  return null;
}

/**
 * Compute dynamic URL for preview deployments.
 *
 * In preview environments, we derive all app URLs from VERCEL_BRANCH_URL by
 * swapping the app type in the hostname. This enables full-stack preview
 * testing where app preview talks to API preview, etc.
 *
 * Note: We use VERCEL_BRANCH_URL (branch-based, consistent across apps) rather than
 * VERCEL_URL (deployment-specific ID, unique per deployment).
 *
 * Example: If VERCEL_BRANCH_URL is "app-stage-git-my-branch-closed-loop.vercel.app"
 * - APP_URL → https://app-stage-git-my-branch-closed-loop.vercel.app
 * - API_URL → https://api-stage-git-my-branch-closed-loop.vercel.app
 * - WEB_URL → https://web-stage-git-my-branch-closed-loop.vercel.app
 *
 * BUILD-TIME BEHAVIOR:
 * This function executes at build time. On Vercel preview builds, VERCEL_ENV and
 * VERCEL_BRANCH_URL are available, enabling cross-app URL derivation. For local
 * development or non-Vercel builds, these env vars are absent, and we gracefully
 * fall back to the configured NEXT_PUBLIC_*_URL values or localhost defaults.
 *
 * @param urlType - Which app this URL represents ("app", "web", or "api")
 * @param fallback - The configured env var value to use for non-preview
 */
const TRAILING_SLASHES = /\/+$/;
function stripTrailingSlashes(url: string): string {
  return url.replace(TRAILING_SLASHES, "");
}

function getDynamicUrl(urlType: AppType, fallback: string | undefined): string {
  const vercelEnv = process.env.VERCEL_ENV;
  const branchUrl = process.env.VERCEL_BRANCH_URL ?? process.env.VERCEL_URL;
  const currentApp = getCurrentAppType();
  const envSuffix = getCurrentEnvSuffix();

  const isPreviewLike =
    vercelEnv === "preview" &&
    ((branchUrl?.includes(".preview.") ?? false) ||
      (branchUrl?.includes("-git-") ?? false));

  if (isPreviewLike && branchUrl && currentApp && envSuffix) {
    const searchPattern = new RegExp(`^(${currentApp})(-${envSuffix})`);
    const match = branchUrl.match(searchPattern);

    if (match) {
      const targetUrl = branchUrl.replace(searchPattern, `${urlType}$2`);
      return stripTrailingSlashes(`https://${targetUrl}`);
    }
    console.warn(
      `[next-config] Preview URL derivation failed: expected pattern "${currentApp}-${envSuffix}" not found at start of VERCEL_BRANCH_URL="${branchUrl}". Falling back to configured URL.`
    );
  }

  const defaults: Record<AppType, string> = {
    app: "http://localhost:3000",
    web: "http://localhost:3001",
    api: "http://localhost:3002",
  };
  return stripTrailingSlashes(fallback ?? defaults[urlType]);
}

export const keys = () =>
  createEnv({
    emptyStringAsUndefined: true,
    server: {
      ANALYZE: z.string().optional(),

      DESKTOP_SESSION_JWT_SECRET: z
        .string()
        .min(RUNNER_JWT_MIN_SECRET_LENGTH)
        .refine((value) => new Set(value).size >= RUNNER_JWT_MIN_UNIQUE_CHARS, {
          message: `DESKTOP_SESSION_JWT_SECRET is too weak (must contain at least ${RUNNER_JWT_MIN_UNIQUE_CHARS} unique characters)`,
        })
        .optional(),

      NEXT_RUNTIME: z.enum(["nodejs", "edge"]).optional(),

      VERCEL: z.string().optional(),
      VERCEL_ENV: z.enum(["development", "preview", "production"]).optional(),
      VERCEL_URL: z.string().optional(),
      VERCEL_BRANCH_URL: z.string().optional(),
      VERCEL_REGION: z.string().optional(),
      VERCEL_PROJECT_PRODUCTION_URL: z.string().optional(),
    },
    client: {
      NEXT_PUBLIC_APP_URL: z.url(),
      NEXT_PUBLIC_WEB_URL: z.url(),
      NEXT_PUBLIC_API_URL: z.url(),
      NEXT_PUBLIC_DOCS_URL: z.url().optional(),
    },
    runtimeEnv: {
      ANALYZE: process.env.ANALYZE,
      DESKTOP_SESSION_JWT_SECRET: process.env.DESKTOP_SESSION_JWT_SECRET,
      NEXT_RUNTIME: process.env.NEXT_RUNTIME,
      VERCEL: process.env.VERCEL,
      VERCEL_ENV: process.env.VERCEL_ENV,
      VERCEL_URL: process.env.VERCEL_URL,
      VERCEL_BRANCH_URL: process.env.VERCEL_BRANCH_URL,
      VERCEL_REGION: process.env.VERCEL_REGION,
      VERCEL_PROJECT_PRODUCTION_URL: process.env.VERCEL_PROJECT_PRODUCTION_URL,
      NEXT_PUBLIC_APP_URL: getDynamicUrl(
        "app",
        process.env.NEXT_PUBLIC_APP_URL
      ),
      NEXT_PUBLIC_WEB_URL: getDynamicUrl(
        "web",
        process.env.NEXT_PUBLIC_WEB_URL
      ),
      NEXT_PUBLIC_API_URL: getDynamicUrl(
        "api",
        process.env.NEXT_PUBLIC_API_URL
      ),
      NEXT_PUBLIC_DOCS_URL: process.env.NEXT_PUBLIC_DOCS_URL,
    },
  });
