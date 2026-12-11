import {
  type AppEnvironment,
  PRODUCTION_APP_HOST,
} from "@repo/analytics/environment";
import { isValidGaMeasurementId } from "@repo/analytics/keys";

export function shouldEnableContentSecurityPolicy(
  cspEnabled: string | undefined,
  vercelEnv: string | undefined
): boolean {
  return cspEnabled === "true" && vercelEnv !== "preview";
}

const STAGE_API_DOMAIN = "stage.example";
const STAGE_PREVIEW_API_SOURCE = `https://*.preview.${STAGE_API_DOMAIN}`;

type ConnectSrcOptions = {
  apiUrl: string;
  environment: AppEnvironment;
  gaMeasurementId: string | undefined;
  electronHostnames: string[];
  extraSources?: string[];
  realtimeUrl?: string;
  docSyncUrl?: string;
};

export function buildConnectSrc({
  apiUrl,
  environment,
  gaMeasurementId,
  electronHostnames,
  extraSources,
  realtimeUrl,
  docSyncUrl,
}: ConnectSrcOptions): string[] {
  return [
    "self",
    apiUrl,
    "https://browser-intake-datadoghq.com",
    "https://*.browser-intake-datadoghq.com",
    // Include Google Analytics only when the measurement ID is one GA will
    // actually mount under. Without it, browser extension injections and
    // speculative GA requests are noise: false-positive reports where the
    // policy reports, blocked requests for beacons the deployment never
    // wanted where it enforces (ISS-8437).
    //
    // ISS-8950 Property 3: this is the SAME predicate `AnalyticsProvider`
    // gates `<GoogleAnalytics>` on, imported rather than re-derived, so the
    // allowlist and the mount cannot disagree. Plain truthiness here admitted
    // both hosts for a placeholder id (`G-placeholder-GAID`) that never
    // mounts GA — and would, symmetrically, have gone on admitting them for a
    // shape the mount had started rejecting. One predicate, two consumers.
    //
    // Scope is `apps/app`. `apps/web` lists GA's hosts unconditionally on
    // purpose, not by oversight: its layout also mounts a hard-coded
    // <GoogleTagManager gtmId>, which loads GA independently of this ID, so
    // gating that surface on the ID would cut beacons GTM really does send.
    ...(isValidGaMeasurementId(gaMeasurementId)
      ? ["https://www.google-analytics.com/", "https://www.google.com"]
      : []),
    ...(isStageDeployment(apiUrl, environment)
      ? [STAGE_PREVIEW_API_SOURCE]
      : []),
    ...electronHostnames,
    ...(extraSources ?? []),
    ...(realtimeUrl ? [new URL(realtimeUrl).origin] : []),
    ...(docSyncUrl ? [new URL(docSyncUrl).origin] : []),
  ];
}

function isStageDeployment(
  apiUrl: string,
  environment: AppEnvironment
): boolean {
  if (environment !== "stage") {
    return false;
  }

  try {
    const { hostname } = new URL(apiUrl);
    return (
      hostname === STAGE_API_DOMAIN || hostname.endsWith(`.${STAGE_API_DOMAIN}`)
    );
  } catch {
    return false;
  }
}

export function enforcesContentSecurityPolicy(
  apiUrl: string,
  environment: AppEnvironment,
  requestHostname: string
): boolean {
  return (
    isStageDeployment(apiUrl, environment) ||
    (environment === "prod" && requestHostname === PRODUCTION_APP_HOST)
  );
}

const UNUSED_SOURCES: ReadonlySet<string> = new Set([
  "'strict-dynamic'",
  "https://*.js.stripe.com",
  "https://js.stripe.com",
  "https://hooks.stripe.com",
  "https://api.stripe.com",
  "https://maps.googleapis.com",
]);
const SCRIPT_SRC = "script-src";
const NARROWED_DIRECTIVES: ReadonlySet<string> = new Set([
  "connect-src",
  "frame-src",
  SCRIPT_SRC,
]);

const WHITESPACE = /\s+/;
const GOOGLE_TAG_MANAGER_SOURCE = "https://www.googletagmanager.com";
const CLERK_TURNSTILE_SOURCE = "https://challenges.cloudflare.com";

type ScriptSourceOptions = {
  clerkPublishableKey: string | undefined;
  gaMeasurementId: string | undefined;
};

export function buildScriptSources({
  clerkPublishableKey,
  gaMeasurementId,
}: ScriptSourceOptions): string[] {
  const clerkHost = clerkFrontendApiHost(clerkPublishableKey);
  return [
    ...(clerkHost ? [`https://${clerkHost}`] : []),
    CLERK_TURNSTILE_SOURCE,
    ...(isValidGaMeasurementId(gaMeasurementId)
      ? [GOOGLE_TAG_MANAGER_SOURCE]
      : []),
  ];
}

export function narrowPolicy(policy: string, extraSources: string[]): string {
  return policy
    .split(";")
    .map((directive) => {
      const [name = "", ...sources] = directive.trim().split(WHITESPACE);
      if (!NARROWED_DIRECTIVES.has(name)) {
        return directive.trim();
      }
      const kept = sources.filter((source) => !UNUSED_SOURCES.has(source));
      const added = name === SCRIPT_SRC ? extraSources : [];
      return [name, ...new Set([...kept, ...added])].join(" ");
    })
    .join("; ");
}

const PUBLISHABLE_KEY_PREFIX = /^pk_(test|live)_/;

function clerkFrontendApiHost(
  publishableKey: string | undefined
): string | undefined {
  if (!(publishableKey && PUBLISHABLE_KEY_PREFIX.test(publishableKey))) {
    return;
  }
  try {
    const decoded = atob(publishableKey.replace(PUBLISHABLE_KEY_PREFIX, ""));
    return decoded.endsWith("$") ? decoded.slice(0, -1) : undefined;
  } catch {
    return;
  }
}
