import type { DesktopIdentity } from "@repo/api/src/types/desktop-identity";
import type { RedeemDesktopAuthorizationCodeFn } from "../auth/desktop-authorize-client.js";
import type { DesktopPkce } from "../auth/desktop-authorize-pkce.js";
import type { redeemDesktopBootstrap } from "../auth/desktop-bootstrap-client.js";
import type { DesktopLoopbackListener } from "../auth/desktop-loopback-listener.js";
import type { DesktopPopSigner } from "../auth/desktop-pop.js";
import type { DesktopAuthFailureEventInput } from "../cloud/auth-failure-telemetry.js";
import type {
  refreshDesktopSession,
  revokeDesktopSession,
} from "./desktop-session-client.js";
import type { DesktopSessionStore } from "./desktop-session-store.js";
import type { DesktopSignInAnalytics } from "./desktop-sign-in-analytics.js";

export type DesktopSessionClientFns = {
  refresh: typeof refreshDesktopSession;
  revoke: typeof revokeDesktopSession;
};

export type DesktopDeviceDescriptor = {
  gatewayId: string;
  gatewayPublicKeyPem: string;
  machineName: string;
  platform: string;
  desktopVersion: string;
};

export type DesktopBrowserSignInDeps = {
  resolveWebAppOrigin: () => string;
  resolveDeviceDescriptor: () => DesktopDeviceDescriptor;
  openExternal: (url: string) => Promise<void>;
  logDiagnostic?: (message: string) => void;
  startLoopbackListener?: () => Promise<DesktopLoopbackListener>;
  generatePkce?: () => DesktopPkce;
  generateState?: () => string;
  redeem?: RedeemDesktopAuthorizationCodeFn;
  redeemBootstrap?: typeof redeemDesktopBootstrap;
  fetchAccount?: (accessToken: string) => Promise<DesktopIdentity | null>;
  callbackTimeoutMs?: number;
  emailCallbackTimeoutMs?: number;
  delayMs?: (ms: number, signal: AbortSignal) => Promise<void>;
};

export type DesktopExistingUserDeps = {
  hasApiKey: () => boolean;
  hasDismissedPrompt: () => boolean;
  persistDismissal: () => void;
};

export type DesktopSessionManagerDeps = {
  store: DesktopSessionStore;
  popSigner: DesktopPopSigner;
  resolveApiOrigin: () => string;
  resolveGatewayId: () => string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  refreshSkewMs?: number;
  client?: DesktopSessionClientFns;
  browserSignIn?: DesktopBrowserSignInDeps;
  beginSignInAnalytics?: () => DesktopSignInAnalytics | null;
  existingUser?: DesktopExistingUserDeps;
  reportAuthFailure?: (input: DesktopAuthFailureEventInput) => void;
  logDiagnostic?: (message: string) => void;
};

export type ResolvedBrowserSignInDeps = DesktopBrowserSignInDeps & {
  startLoopbackListener: () => Promise<DesktopLoopbackListener>;
  generatePkce: () => DesktopPkce;
  generateState: () => string;
  redeem: RedeemDesktopAuthorizationCodeFn;
  redeemBootstrap: typeof redeemDesktopBootstrap;
  fetchAccount: (accessToken: string) => Promise<DesktopIdentity | null>;
  callbackTimeoutMs: number;
  emailCallbackTimeoutMs: number;
  delayMs: (ms: number, signal: AbortSignal) => Promise<void>;
  logDiagnostic: (message: string) => void;
};
