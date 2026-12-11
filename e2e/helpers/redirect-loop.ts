import { type Response, test } from "@playwright/test";

const REDIRECT_LOOP_ERROR_TEXT = "ERR_TOO_MANY_REDIRECTS";

export const APP_ENTRY_NAVIGATION_ATTEMPTS = 3;

export function isRedirectLoopError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes(REDIRECT_LOOP_ERROR_TEXT);
}

export type SettledNavigationOptions = {
  attempts?: number;
  log?: (message: string) => void;
  onRedirectLoop?: (attempt: number) => Promise<unknown>;
  budgetMs?: number;
  now?: () => number;
};

export async function navigateUntilRedirectChainSettles<T>(
  navigate: () => Promise<T>,
  options: SettledNavigationOptions = {}
): Promise<T> {
  const attempts = options.attempts ?? APP_ENTRY_NAVIGATION_ATTEMPTS;
  const now = options.now ?? Date.now;
  const startedAt = now();

  let lastError: unknown;
  let spent = 0;
  let outOfBudget = false;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const attemptStartedAt = now();
    try {
      return await navigate();
    } catch (error) {
      if (!isRedirectLoopError(error)) {
        throw error;
      }
      lastError = error;
      spent = attempt;
      const attemptMs = now() - attemptStartedAt;
      options.log?.(
        `redirect chain did not settle on attempt ${attempt}/${attempts} (${attemptMs}ms)`
      );
      if (attempt < attempts) {
        const affordable = canAffordAnotherAttempt(
          options.budgetMs,
          now() - startedAt,
          attemptMs
        );
        if (!affordable) {
          outOfBudget = true;
          break;
        }
        await options.onRedirectLoop?.(attempt);
      }
    }
  }

  throw new Error(
    `The app's Clerk handshake chain never settled across ${spent} of ${attempts} attempts ` +
      "(ISS-8644). Every attempt reached Chromium's redirect cap, which means " +
      "the app kept re-issuing the handshake and Clerk's own breaker never " +
      "fired — its __clerk_redirect_count cookie is Max-Age=2, so it cannot " +
      "count hops that are more than two seconds apart. Check the app " +
      "container's Clerk publishable/secret key pair (a mismatched pair loops " +
      "forever) and the instance's FAPI reachability from the container." +
      (outOfBudget ? ` ${OUT_OF_BUDGET_NOTE}` : ""),
    { cause: lastError }
  );
}

export type NavigableAppPage = {
  context: () => { clearCookies: () => Promise<unknown> };
  goto: (
    url: string,
    options?: { waitUntil?: "domcontentloaded" | "load" }
  ) => Promise<Response | null>;
};

export function gotoAppEntry(
  page: NavigableAppPage,
  url: string,
  options: {
    mayResetSession: boolean;
    waitUntil?: "domcontentloaded" | "load";
    budgetMs?: number;
  }
): Promise<Response | null> {
  const context = page.context();
  return navigateUntilRedirectChainSettles(
    () => page.goto(url, { waitUntil: options.waitUntil }),
    {
      budgetMs: options.budgetMs ?? runningTestBudgetMs(),
      log: (message) => console.info(`[e2e:redirect-loop] ${url}: ${message}`),
      onRedirectLoop: options.mayResetSession
        ? () => context.clearCookies()
        : undefined,
    }
  );
}

export const APP_ENTRY_NAVIGATION_BUDGET_SHARE = 0.5;

const OUT_OF_BUDGET_NOTE =
  "It stopped before its remaining attempts because the enclosing test's budget " +
  "could not fit another full navigation — one more would have been cut off " +
  "mid-attempt and reported as a bare test timeout carrying none of this detail.";

function canAffordAnotherAttempt(
  budgetMs: number | undefined,
  elapsedMs: number,
  lastAttemptMs: number
): boolean {
  if (budgetMs === undefined) {
    return true;
  }
  return elapsedMs + lastAttemptMs <= budgetMs;
}

function runningTestBudgetMs(): number | undefined {
  try {
    const declared = test.info().timeout;
    if (declared <= 0) {
      return undefined;
    }
    return Math.floor(declared * APP_ENTRY_NAVIGATION_BUDGET_SHARE);
  } catch {
    return undefined;
  }
}
