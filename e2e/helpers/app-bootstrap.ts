import {
  type BrowserContext,
  expect,
  type Locator,
  type Page,
  type Route,
  type TestInfo,
} from "@playwright/test";
import { WORKSPACE_MENU_TRIGGER_LABEL } from "@repo/api/src/types/workspace-menu";
import { WEB_CANONICAL_LANDING_HREF } from "@repo/app/shared/lib/primary-nav-destinations";
import { getApiBaseUrl } from "./api-url";
import { isClerkFreeRun } from "./clerk-free";

const V1_SHELL_TRIGGER_NAME = "Open organization switcher";
export const RE_OPEN_ORGANIZATION_SWITCHER = new RegExp(
  V1_SHELL_TRIGGER_NAME,
  "i"
);
const NO_SHELL_TRIGGER_RENDERED = `neither V1 "${V1_SHELL_TRIGGER_NAME}" nor V2 "${WORKSPACE_MENU_TRIGGER_LABEL}" rendered`;

const RE_DASHBOARD_NAV = /^Dashboard$/;
const RE_GET_STARTED = /get started/i;
const RE_SKIP_FOR_NOW = /skip for now/i;
const RE_SKIP_ANYWAY = /skip anyway/i;
const RE_TEAM_NAME = /team name/i;
const RE_CREATE_TEAM = /create team/i;
const RE_PROJECT_NAME = /project name/i;
const RE_CREATE_PROJECT = /create project/i;
const RE_GO_TO_MY_TASKS = /go to my tasks/i;
const AUTHENTICATED_ENTRY_TIMEOUT_MS = 30_000;
const AUTHENTICATED_ENTRY_POLL_MS = 250;

export const UNNAMED_BLOCKING_DIALOG = "unnamed dialog";

const MODAL_DIALOG_SELECTOR = '[role="dialog"][aria-modal="true"]';

const HEADING_READ_TIMEOUT_MS = 2000;

export const AUTHENTICATED_ENTRY_FAILURE = `Authenticated app did not render shell or onboarding: ${NO_SHELL_TRIGGER_RENDERED}`;
const SHELL_NOT_RENDERED = "Authenticated shell did not render";

const NO_DASHBOARD_NAV_RENDERED = `no nav link matching ${RE_DASHBOARD_NAV} rendered`;
export const NO_CONTENT_RENDERED = "the main region rendered nothing";

const SHELL_AFFORDANCE_TIMEOUT_MS = 30_000;
const TRAILING_SLASHES_REGEX = /\/+$/;

type ClerkWindow = Window & {
  Clerk?: {
    loaded?: boolean;
    session?: {
      getToken?: () => Promise<string | null>;
    } | null;
    user?: {
      id?: string | null;
    } | null;
  };
};

type AuthApiDiagnostics = {
  appOrigin: string;
  browserResolvedApiOrigin: string | null;
  clerkLoaded: boolean;
  configuredApiOrigin: string;
  hasToken: boolean;
  userId: string | null;
};

type MeProbeResult = {
  bodyPreview: string | null;
  error: string | null;
  ok: boolean;
  status: number | null;
  url: string | null;
};

type AuthenticatedEntry = "shell" | "onboarding";

const bridgedContexts = new WeakSet<BrowserContext>();

function stripTrailingSlashes(url: string) {
  return url.replace(TRAILING_SLASHES_REGEX, "");
}

function isPreviewApiOrigin(origin: string) {
  let hostname: string;
  try {
    hostname = new URL(origin).hostname;
  } catch {
    return false;
  }
  return (
    (hostname.includes(".preview.") || hostname.includes(".vercel.app")) &&
    hostname.startsWith("api-")
  );
}

export async function installConfiguredApiOriginBridge(
  page: Page,
  configuredApiOrigin: string,
  browserApiOrigin: string | null = resolveDefaultBrowserApiOrigin()
) {
  const context = page.context();
  if (bridgedContexts.has(context)) {
    return;
  }
  bridgedContexts.add(context);

  const targetApiOrigin = stripTrailingSlashes(configuredApiOrigin);
  await context.route("**/*", async (route) => {
    const requestUrl = new URL(route.request().url());

    if (
      requestUrl.origin === targetApiOrigin ||
      requestUrl.origin !== browserApiOrigin
    ) {
      await route.fallback();
      return;
    }

    const proxiedUrl = `${targetApiOrigin}${requestUrl.pathname}${requestUrl.search}${requestUrl.hash}`;
    try {
      const response = await fetchUpstream(route, proxiedUrl);
      await route.fulfill({ response });
    } catch {
      await route.abort().catch(() => undefined);
    }
  });
}

export const CLERK_USER_WAIT_TIMEOUT_MS = 15_000;

export const CLERK_USER_RELOAD_ATTEMPTS = 3;

async function waitForClerkUserHydrated(page: Page) {
  await page.waitForFunction(
    () => (window as ClerkWindow).Clerk !== undefined,
    undefined,
    { timeout: CLERK_USER_WAIT_TIMEOUT_MS }
  );
  await page.waitForFunction(
    () =>
      Boolean(
        (window as ClerkWindow).Clerk?.loaded &&
          (window as ClerkWindow).Clerk?.user?.id
      ),
    undefined,
    {
      timeout: CLERK_USER_WAIT_TIMEOUT_MS,
    }
  );
}

export async function waitForClerkUser(page: Page) {
  if (isClerkFreeRun()) {
    return;
  }

  let lastError: unknown;
  for (let attempt = 1; attempt <= CLERK_USER_RELOAD_ATTEMPTS; attempt += 1) {
    try {
      await waitForClerkUserHydrated(page);
      return;
    } catch (error) {
      lastError = error;
      if (attempt < CLERK_USER_RELOAD_ATTEMPTS) {
        await page.reload({ waitUntil: "domcontentloaded" });
      }
    }
  }
  throw lastError;
}

function isVisible(locator: Locator) {
  return locator.isVisible().catch(() => false);
}

export function authenticatedShellTrigger(page: Page): Locator {
  return page
    .getByRole("button", { name: RE_OPEN_ORGANIZATION_SWITCHER })
    .or(page.getByRole("button", { name: WORKSPACE_MENU_TRIGGER_LABEL }))
    .first();
}

async function blockingDialogHeading(page: Page): Promise<string | null> {
  const dialog = page.locator(MODAL_DIALOG_SELECTOR).first();
  if (!(await dialog.isVisible().catch(() => false))) {
    return null;
  }
  const heading = await dialog
    .getByRole("heading")
    .first()
    .innerText({ timeout: HEADING_READ_TIMEOUT_MS })
    .catch(() => null);

  return heading?.trim() || UNNAMED_BLOCKING_DIALOG;
}

export async function waitForAuthenticatedEntry(
  page: Page,
  timeoutMs: number = AUTHENTICATED_ENTRY_TIMEOUT_MS
): Promise<AuthenticatedEntry> {
  await waitForClerkUser(page);

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isVisible(authenticatedShellTrigger(page))) {
      return "shell";
    }

    if (await isVisible(page.getByRole("button", { name: RE_GET_STARTED }))) {
      return "onboarding";
    }

    await page.waitForTimeout(AUTHENTICATED_ENTRY_POLL_MS);
  }

  const dialogHeading = await blockingDialogHeading(page);
  throw new Error(
    dialogHeading === null
      ? AUTHENTICATED_ENTRY_FAILURE
      : `${AUTHENTICATED_ENTRY_FAILURE}: a modal dialog ("${dialogHeading}") is covering it`
  );
}

async function completeOnboarding(page: Page) {
  await page.getByRole("button", { name: RE_GET_STARTED }).click();
  await page.getByRole("button", { name: RE_SKIP_FOR_NOW }).click();
  await page.getByRole("button", { name: RE_SKIP_ANYWAY }).click();

  await page.getByLabel(RE_TEAM_NAME).fill(`E2E Test Team ${Date.now()}`);
  await page.getByRole("button", { name: RE_CREATE_TEAM }).click();

  await page.getByLabel(RE_PROJECT_NAME).fill(`E2E Test Project ${Date.now()}`);
  await page.getByRole("button", { name: RE_CREATE_PROJECT }).click();

  await page.getByRole("button", { name: RE_SKIP_FOR_NOW }).click();
  await page.getByRole("button", { name: RE_SKIP_FOR_NOW }).click();
  await page.getByRole("button", { name: RE_SKIP_FOR_NOW }).click();

  await page.getByRole("button", { name: RE_GO_TO_MY_TASKS }).click();
  await page.waitForURL("**/my-artifacts**", { timeout: 30_000 });
}

export async function ensureAuthenticatedShellReady(
  page: Page,
  timeoutMs: number = SHELL_AFFORDANCE_TIMEOUT_MS
) {
  await waitForClerkUser(page);
  await expectShellRendered(page, timeoutMs);
}

function collectAuthApiDiagnostics(
  page: Page,
  configuredApiOrigin: string
): Promise<AuthApiDiagnostics> {
  return page.evaluate(async (apiOrigin) => {
    const hostname = window.location.hostname;
    const rewrittenHostname =
      (hostname.includes(".preview.") || hostname.includes(".vercel.app")) &&
      hostname.startsWith("app-")
        ? hostname.replace("app-", "api-")
        : null;
    const token = await (window as ClerkWindow).Clerk?.session?.getToken?.();

    return {
      appOrigin: window.location.origin,
      browserResolvedApiOrigin: rewrittenHostname
        ? `${window.location.protocol}//${rewrittenHostname}`
        : null,
      clerkLoaded: Boolean((window as ClerkWindow).Clerk?.loaded),
      configuredApiOrigin: apiOrigin,
      hasToken: Boolean(token),
      userId: (window as ClerkWindow).Clerk?.user?.id ?? null,
    };
  }, configuredApiOrigin);
}

function probeAuthenticatedMe(
  page: Page,
  apiOrigin: string
): Promise<MeProbeResult> {
  return page.evaluate(async (configuredApiOrigin) => {
    const clerk = (window as ClerkWindow).Clerk;
    const token = await clerk?.session?.getToken?.();

    try {
      const response = await fetch(`${configuredApiOrigin}/me`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });

      return {
        bodyPreview: (await response.text()).slice(0, 500),
        error: null,
        ok: response.ok,
        status: response.status,
        url: response.url,
      };
    } catch (error) {
      return {
        bodyPreview: null,
        error: error instanceof Error ? error.message : String(error),
        ok: false,
        status: null,
        url: `${configuredApiOrigin}/me`,
      };
    }
  }, apiOrigin);
}

const CANONICAL_LANDING_URL_GLOB = `**${WEB_CANONICAL_LANDING_HREF}**`;

function waitForCurrentUserResponse(page: Page, expectedMeUrl: string) {
  return page.waitForResponse(
    (response) =>
      response.request().method() === "GET" &&
      (response.url() === expectedMeUrl || response.url().endsWith("/me")) &&
      response.ok(),
    { timeout: 30_000 }
  );
}

type EnterShellOptions = {
  ride?: boolean;
};

async function enterAuthenticatedShell(
  page: Page,
  options: EnterShellOptions = {}
) {
  const ride = options.ride ?? false;
  const expectedApiOrigin = getApiBaseUrl();
  const expectedMeUrl = `${expectedApiOrigin}/me`;
  await installConfiguredApiOriginBridge(page, expectedApiOrigin);

  let currentUserResponse: ReturnType<
    typeof waitForCurrentUserResponse
  > | null = null;

  if (ride) {
    await page
      .waitForURL(CANONICAL_LANDING_URL_GLOB, { waitUntil: "domcontentloaded" })
      .catch(() => undefined);
  } else {
    currentUserResponse = waitForCurrentUserResponse(page, expectedMeUrl);
    await page.goto(WEB_CANONICAL_LANDING_HREF);
  }

  const entry = await waitForAuthenticatedEntry(page);
  if (entry === "onboarding") {
    currentUserResponse?.catch(() => undefined);
    await completeOnboarding(page);

    currentUserResponse = waitForCurrentUserResponse(page, expectedMeUrl);
    await page.goto(WEB_CANONICAL_LANDING_HREF);
  }

  await ensureAuthenticatedShellReady(page);

  if (!currentUserResponse) {
    return;
  }

  try {
    await currentUserResponse;
  } catch (error) {
    const [authDiagnostics, meProbe] = await Promise.all([
      collectAuthApiDiagnostics(page, expectedApiOrigin),
      probeAuthenticatedMe(page, expectedApiOrigin),
    ]);

    throw new Error(
      [
        "Failed to warm current user against preview API.",
        `expectedApiOrigin=${expectedApiOrigin}`,
        `expectedMeUrl=${expectedMeUrl}`,
        `appOrigin=${authDiagnostics.appOrigin}`,
        `configuredApiOrigin=${authDiagnostics.configuredApiOrigin}`,
        `browserResolvedApiOrigin=${authDiagnostics.browserResolvedApiOrigin ?? "null"}`,
        `clerkLoaded=${String(authDiagnostics.clerkLoaded)}`,
        `userId=${authDiagnostics.userId ?? "null"}`,
        `meProbe=${JSON.stringify(meProbe)}`,
        `cause=${error instanceof Error ? error.message : String(error)}`,
      ].join("\n")
    );
  }
}

export async function confirmAuthenticatedAppAfterRedirect(page: Page) {
  await enterAuthenticatedShell(page, { ride: true });
}

export async function gotoAuthenticatedApp(
  page: Page,
  path: string = WEB_CANONICAL_LANDING_HREF
) {
  await enterAuthenticatedShell(page);

  if (path !== WEB_CANONICAL_LANDING_HREF) {
    await page.goto(path);
    await ensureAuthenticatedShellReady(page);
  }
}

export const API_ORIGIN_BRIDGE_UNAVAILABLE_ANNOTATION =
  "api-origin-bridge-unavailable" as const;

export async function installApiOriginBridgeForTest(
  page: Page,
  annotationSink: Pick<TestInfo, "annotations">,
  resolveApiOrigin: () => string = getApiBaseUrl
): Promise<void> {
  let configuredApiOrigin: string;
  try {
    configuredApiOrigin = resolveApiOrigin();
  } catch (error) {
    const message = redactUrlDetails(
      error instanceof Error ? error.message : String(error)
    );
    annotationSink.annotations.push({
      type: API_ORIGIN_BRIDGE_UNAVAILABLE_ANNOTATION,
      description:
        "installConfiguredApiOriginBridge was skipped; client-side API reads run " +
        `unbridged and will be CORS-blocked on a preview alias: ${message}`,
    });
    return;
  }

  await installConfiguredApiOriginBridge(page, configuredApiOrigin);
}

const APP_ALIAS_PREFIX_REGEX = /^app-/;
const URL_IN_TEXT_REGEX = /https?:\/\/\S+/g;
const TRAILING_PUNCTUATION_REGEX = /[.,;:!?]+$/;
const URL_DETAIL_REDACTION_MARKER = "[redacted]";

function resolveDefaultBrowserApiOrigin(): string | null {
  if (isClerkFreeRun()) {
    return BAKED_BROWSER_API_ORIGIN;
  }
  return resolveBrowserApiOrigin(process.env.BASE_URL ?? "");
}

export const BAKED_BROWSER_API_ORIGIN = "http://localhost:3002";

export function resolveBrowserApiOrigin(appOrigin: string): string | null {
  let url: URL;
  try {
    url = new URL(appOrigin);
  } catch {
    return null;
  }

  if (!url.hostname.startsWith("app-")) {
    return null;
  }

  const candidate = `${url.protocol}//${url.hostname.replace(
    APP_ALIAS_PREFIX_REGEX,
    "api-"
  )}`;
  return isPreviewApiOrigin(candidate) ? candidate : null;
}

function redactUrlDetails(message: string): string {
  return message.replace(URL_IN_TEXT_REGEX, (match) => {
    const trailing = TRAILING_PUNCTUATION_REGEX.exec(match)?.[0] ?? "";
    const candidate = match.slice(0, match.length - trailing.length);

    let url: URL;
    try {
      url = new URL(candidate);
    } catch {
      return match;
    }

    const carriesDetail =
      Boolean(url.username || url.password || url.search || url.hash) ||
      (url.pathname !== "" && url.pathname !== "/");
    const origin = `${url.protocol}//${url.host}`;
    return carriesDetail
      ? `${origin}${URL_DETAIL_REDACTION_MARKER}${trailing}`
      : `${origin}${trailing}`;
  });
}

async function expectShellRendered(
  page: Page,
  timeoutMs: number
): Promise<void> {
  await expect(
    authenticatedShellTrigger(page),
    `${SHELL_NOT_RENDERED}: ${NO_SHELL_TRIGGER_RENDERED}`
  ).toBeVisible({ timeout: timeoutMs });
  await expect(
    page.getByRole("link", { name: RE_DASHBOARD_NAV }).first(),
    `${SHELL_NOT_RENDERED}: ${NO_DASHBOARD_NAV_RENDERED}`
  ).toBeVisible({ timeout: timeoutMs });
  await expect(
    page.getByRole("main"),
    `${SHELL_NOT_RENDERED}: ${NO_CONTENT_RENDERED}`
  ).not.toBeEmpty({ timeout: timeoutMs });
}

const STALE_SOCKET_RESET_REGEX = /socket hang up|ECONNRESET/;
const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * `route.fetch` runs on Playwright's process-wide keep-alive agent, which never
 * expires an idle socket, while the api's Node server closes one after its
 * `keepAliveTimeout` (`API_KEEP_ALIVE_TIMEOUT_MS` in
 * `apps/api/lib/start-api-server.ts`). A request handed a socket in that instant
 * is reset before the api reads it (ISS-10807), a reset Chrome itself would
 * resend. Resend once, and only a read: a reset cannot prove a write went unread.
 *
 * The warn is the only record that a resend happened, so ISS-10807's signature
 * going quiet after merge can be told apart from the race being papered over.
 * That is why this is not `route.fetch({ maxRetries })`: Playwright would resend
 * where the bridge cannot see it, and the error `code` does not cross to this
 * side (only name, message and stack do), so the message is what we can match.
 */
async function fetchUpstream(route: Route, url: string) {
  try {
    return await route.fetch({ url });
  } catch (error) {
    const method = route.request().method();
    if (
      !(
        READ_METHODS.has(method) && STALE_SOCKET_RESET_REGEX.test(String(error))
      )
    ) {
      throw error;
    }
    console.warn(
      `[ISS-10807] bridged ${method} ${new URL(url).pathname} was reset on a pooled socket; resending once: ${String(error)}`
    );
    return route.fetch({ url });
  }
}
