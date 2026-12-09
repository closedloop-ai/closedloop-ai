import {
  DESKTOP_EMAIL_CALLBACK_TIMEOUT_MS,
  DESKTOP_OAUTH_CALLBACK_TIMEOUT_MS,
  type DesktopSignInFraming,
  DesktopSignInMethod,
} from "@repo/api/src/types/desktop-authorize-url";
import {
  buildDesktopAuthorizeUrl,
  redeemDesktopAuthorizationCode,
} from "../auth/desktop-authorize-client.js";
import {
  type DesktopPkce,
  generateDesktopPkce,
  generateOAuthState,
} from "../auth/desktop-authorize-pkce.js";
import { redeemDesktopBootstrap } from "../auth/desktop-bootstrap-client.js";
import { fetchDesktopIdentity } from "../auth/desktop-identity-client.js";
import {
  type DesktopLoopbackListener,
  startDesktopLoopbackListener,
} from "../auth/desktop-loopback-listener.js";
import type {
  DesktopBrowserSignInDeps,
  DesktopDeviceDescriptor,
  DesktopSessionManagerDeps,
  ResolvedBrowserSignInDeps,
} from "./desktop-session-manager-types.js";
import { defaultDesktopSessionTimeout } from "./desktop-session-timeout.js";

type PrepareDeps = Required<
  Pick<
    DesktopBrowserSignInDeps,
    | "resolveDeviceDescriptor"
    | "resolveWebAppOrigin"
    | "generatePkce"
    | "generateState"
    | "startLoopbackListener"
    | "logDiagnostic"
  >
>;

export async function prepareBrowserSignIn(
  deps: PrepareDeps,
  method?: DesktopSignInMethod,
  emailHint?: string,
  framing?: DesktopSignInFraming
): Promise<{
  listener: DesktopLoopbackListener;
  authorizeUrl: string;
  pkce: DesktopPkce;
  state: string;
  descriptor: DesktopDeviceDescriptor;
} | null> {
  let listener: DesktopLoopbackListener | null = null;
  try {
    const descriptor = deps.resolveDeviceDescriptor();
    const webAppOrigin = deps.resolveWebAppOrigin();
    const pkce = deps.generatePkce();
    const state = deps.generateState();
    listener = await deps.startLoopbackListener();
    const authorizeUrl = buildDesktopAuthorizeUrl({
      webAppOrigin,
      codeChallenge: pkce.codeChallenge,
      codeChallengeMethod: pkce.codeChallengeMethod,
      state,
      redirectUri: listener.redirectUri,
      gatewayId: descriptor.gatewayId,
      gatewayPublicKeyPem: descriptor.gatewayPublicKeyPem,
      deviceName: descriptor.machineName,
      platform: descriptor.platform,
      method,
      emailHint: method === DesktopSignInMethod.Email ? emailHint : undefined,
      framing: method === DesktopSignInMethod.Email ? framing : undefined,
    });
    return { listener, authorizeUrl, pkce, state, descriptor };
  } catch (error) {
    if (listener) {
      await listener.close().catch(() => undefined);
    }
    deps.logDiagnostic(
      `Browser sign-in failed to start: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    return null;
  }
}

export async function awaitLoopbackCallback(
  deps: Required<Pick<DesktopBrowserSignInDeps, "delayMs">>,
  runSignal: AbortSignal,
  listener: DesktopLoopbackListener,
  callbackTimeoutMs: number
): Promise<
  | {
      kind: "received";
      code: string | null;
      state: string | null;
      error: string | null;
      accountCreated: boolean;
      desktopBootstrap: boolean;
    }
  | { kind: "timeout" }
  | { kind: "cancelled" }
> {
  if (runSignal.aborted) {
    return { kind: "cancelled" };
  }
  const raceAbort = new AbortController();
  const onRunAbort = () => raceAbort.abort();
  runSignal.addEventListener("abort", onRunAbort, { once: true });
  try {
    const timeout = deps
      .delayMs(callbackTimeoutMs, raceAbort.signal)
      .then(() => "timeout" as const);
    const callback = listener
      .waitForCallback(raceAbort.signal)
      .then((value) => value ?? ("aborted" as const));
    const outcome = await Promise.race([callback, timeout]);
    if (outcome === "timeout") {
      return { kind: "timeout" };
    }
    if (outcome === "aborted") {
      return { kind: "cancelled" };
    }
    return {
      kind: "received",
      code: outcome.code,
      state: outcome.state,
      error: outcome.error,
      accountCreated: outcome.accountCreated,
      desktopBootstrap: outcome.desktopBootstrap ?? false,
    };
  } finally {
    raceAbort.abort();
    runSignal.removeEventListener("abort", onRunAbort);
  }
}

export function resolveBrowserSignInDeps(
  deps: DesktopSessionManagerDeps
): ResolvedBrowserSignInDeps | undefined {
  if (!deps.browserSignIn) {
    return undefined;
  }
  return {
    ...deps.browserSignIn,
    startLoopbackListener:
      deps.browserSignIn.startLoopbackListener ??
      (() => startDesktopLoopbackListener()),
    generatePkce:
      deps.browserSignIn.generatePkce ?? (() => generateDesktopPkce()),
    generateState:
      deps.browserSignIn.generateState ?? (() => generateOAuthState()),
    redeem: deps.browserSignIn.redeem ?? redeemDesktopAuthorizationCode,
    redeemBootstrap:
      deps.browserSignIn.redeemBootstrap ?? redeemDesktopBootstrap,
    fetchAccount:
      deps.browserSignIn.fetchAccount ??
      ((accessToken) =>
        fetchDesktopIdentity({
          fetch: deps.fetchImpl,
          getAccessToken: () => Promise.resolve(accessToken),
          getApiOrigin: () => deps.resolveApiOrigin(),
        })),
    callbackTimeoutMs:
      deps.browserSignIn.callbackTimeoutMs ?? DESKTOP_OAUTH_CALLBACK_TIMEOUT_MS,
    emailCallbackTimeoutMs:
      deps.browserSignIn.emailCallbackTimeoutMs ??
      DESKTOP_EMAIL_CALLBACK_TIMEOUT_MS,
    delayMs: deps.browserSignIn.delayMs ?? defaultDesktopSessionTimeout,
    logDiagnostic:
      deps.browserSignIn.logDiagnostic ??
      deps.logDiagnostic ??
      (() => undefined),
  };
}
