import type { Page } from "@playwright/test";
import { LOCAL_TRUSTED_CLIENT_TOKEN } from "@repo/api/src/types/local-trusted-auth";
import { isClerkFreeRun } from "./clerk-free";

type ClerkWindow = Window & {
  Clerk?: {
    session?: {
      getToken?: () => Promise<string | null>;
    } | null;
  };
};

export async function getClerkBearerToken(
  page: Page,
  clerkFree: () => boolean = isClerkFreeRun
): Promise<string> {
  if (clerkFree()) {
    return LOCAL_TRUSTED_CLIENT_TOKEN;
  }

  const token = await page.evaluate(async () => {
    const clerk = (window as ClerkWindow).Clerk;
    return (await clerk?.session?.getToken?.()) ?? null;
  });
  if (!token) {
    throw new Error(
      "Could not extract Clerk session token from page. Call authenticateToApp() first."
    );
  }
  return token;
}
