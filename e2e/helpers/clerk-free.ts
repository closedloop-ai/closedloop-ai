import { type Page, test } from "@playwright/test";
import {
  LOCAL_TRUSTED_DEFAULT_ORG_ID,
  LOCAL_TRUSTED_DEFAULT_USER_ID,
} from "@repo/api/src/types/local-trusted-auth";
import { isClerkFreeProject } from "../playwright-projects";

const CLERK_HOST_PATTERN =
  /^https:\/\/(?:[^/]+\.clerk\.accounts\.dev|[^/]+\.clerk\.com|clerk\.[^/]+)\//;

const CLERK_SESSION_TRAFFIC_PATTERN =
  /\/v1\/(?:client\/(?:sessions|sign_ins|sign_ups)\b|me\/tokens\b)/;

export const CLERK_SESSION_TRAFFIC_FAILURE =
  "This project runs Clerk-free, but the browser requested a Clerk session endpoint";

export function isClerkFreeRun(): boolean {
  try {
    return isClerkFreeProject(test.info().project.name);
  } catch {
    return false;
  }
}

export function isClerkSessionTraffic(url: string): boolean {
  return (
    CLERK_HOST_PATTERN.test(url) && CLERK_SESSION_TRAFFIC_PATTERN.test(url)
  );
}

export async function installClerkSessionTrafficGuard(
  page: Page
): Promise<() => readonly string[]> {
  const seen: string[] = [];

  await page.context().route(
    (url) => isClerkSessionTraffic(url.toString()),
    async (route) => {
      seen.push(route.request().url());
      await route.abort().catch(() => undefined);
    }
  );

  return () => seen;
}

export type ViewScopeIdentity = {
  readonly orgId: string | null;
  readonly userId: string;
};

export async function resolveViewScopeIdentity(
  page: Page,
  clerkFree: () => boolean = isClerkFreeRun
): Promise<ViewScopeIdentity> {
  if (clerkFree()) {
    return localTrustedViewScopeIdentity();
  }

  const handle = await page.waitForFunction(
    () => {
      const clerk = (
        globalThis as typeof globalThis & {
          Clerk?: {
            organization?: { id?: string | null } | null;
            user?: { id?: string | null } | null;
          };
        }
      ).Clerk;
      const userId = clerk?.user?.id ?? null;
      return userId ? { orgId: clerk?.organization?.id ?? null, userId } : null;
    },
    undefined,
    { timeout: CLERK_IDENTITY_TIMEOUT_MS }
  );
  const identity = await handle.jsonValue();
  if (!identity) {
    throw new Error("Web e2e Clerk fixture must expose a signed-in user.");
  }
  return identity;
}

const CLERK_IDENTITY_TIMEOUT_MS = 30_000;

function localTrustedViewScopeIdentity(): ViewScopeIdentity {
  return {
    orgId:
      process.env.E2E_LOCAL_TRUSTED_ORG_ID?.trim() ||
      process.env.SEED_SANDBOX_CLERK_ORG_ID?.trim() ||
      LOCAL_TRUSTED_DEFAULT_ORG_ID,
    userId:
      process.env.E2E_LOCAL_TRUSTED_USER_ID?.trim() ||
      process.env.SEED_SANDBOX_CLERK_USER_ID?.trim() ||
      LOCAL_TRUSTED_DEFAULT_USER_ID,
  };
}
