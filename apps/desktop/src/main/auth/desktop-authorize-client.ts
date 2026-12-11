import {
  DESKTOP_AUTHORIZE_PATHNAME,
  DESKTOP_AUTHORIZE_QUERY_PARAMS,
  DESKTOP_BOOTSTRAP_SUPPORTED_TRUE,
  type DesktopSignInFraming,
  type DesktopSignInMethod,
  encodeDesktopEmailHint,
  encodeDesktopGatewayPublicKey,
} from "@repo/api/src/types/desktop-authorize-url";
import {
  type DesktopSessionResult,
  type DesktopSessionTokens,
  parseSessionTokens,
  postSignedDesktopSession,
} from "../session/desktop-session-client.js";
import type { DesktopPopSigner } from "./desktop-pop.js";

const TOKEN_PATH = "/desktop/authorize/token";

export type BuildDesktopAuthorizeUrlInput = {
  webAppOrigin: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  state: string;
  redirectUri: string;
  gatewayId: string;
  gatewayPublicKeyPem: string;
  deviceName: string;
  platform: string;
  method?: DesktopSignInMethod;
  emailHint?: string;
  framing?: DesktopSignInFraming;
};

export function buildDesktopAuthorizeUrl(
  input: BuildDesktopAuthorizeUrlInput
): string {
  const url = new URL(DESKTOP_AUTHORIZE_PATHNAME, input.webAppOrigin);
  const params = url.searchParams;
  params.set(DESKTOP_AUTHORIZE_QUERY_PARAMS.codeChallenge, input.codeChallenge);
  params.set(
    DESKTOP_AUTHORIZE_QUERY_PARAMS.codeChallengeMethod,
    input.codeChallengeMethod
  );
  params.set(DESKTOP_AUTHORIZE_QUERY_PARAMS.state, input.state);
  params.set(DESKTOP_AUTHORIZE_QUERY_PARAMS.redirectUri, input.redirectUri);
  params.set(DESKTOP_AUTHORIZE_QUERY_PARAMS.gatewayId, input.gatewayId);
  params.set(
    DESKTOP_AUTHORIZE_QUERY_PARAMS.gatewayPublicKey,
    encodeDesktopGatewayPublicKey(input.gatewayPublicKeyPem)
  );
  params.set(DESKTOP_AUTHORIZE_QUERY_PARAMS.deviceName, input.deviceName);
  params.set(DESKTOP_AUTHORIZE_QUERY_PARAMS.platform, input.platform);
  params.set(
    DESKTOP_AUTHORIZE_QUERY_PARAMS.bootstrapSupported,
    DESKTOP_BOOTSTRAP_SUPPORTED_TRUE
  );
  if (input.method) {
    params.set(DESKTOP_AUTHORIZE_QUERY_PARAMS.provider, input.method);
  }
  const encodedEmailHint = input.emailHint
    ? encodeDesktopEmailHint(input.emailHint)
    : null;
  if (encodedEmailHint) {
    params.set(DESKTOP_AUTHORIZE_QUERY_PARAMS.emailHint, encodedEmailHint);
  }
  if (input.framing) {
    params.set(DESKTOP_AUTHORIZE_QUERY_PARAMS.framing, input.framing);
  }
  return url.toString();
}

export type RedeemDesktopAuthorizationCodeInput = {
  apiOrigin: string;
  code: string;
  codeVerifier: string;
  gatewayId: string;
  redirectUri: string;
  popSigner: DesktopPopSigner;
  fetchImpl?: typeof fetch;
};

export type RedeemDesktopAuthorizationCodeFn = (
  input: RedeemDesktopAuthorizationCodeInput
) => Promise<DesktopSessionResult<DesktopSessionTokens>>;

export function redeemDesktopAuthorizationCode(
  input: RedeemDesktopAuthorizationCodeInput
): Promise<DesktopSessionResult<DesktopSessionTokens>> {
  return postSignedDesktopSession({
    apiOrigin: input.apiOrigin,
    path: TOKEN_PATH,
    body: {
      code: input.code,
      codeVerifier: input.codeVerifier,
      gatewayId: input.gatewayId,
      redirectUri: input.redirectUri,
    },
    popSigner: input.popSigner,
    fetchImpl: input.fetchImpl,
    parse: parseSessionTokens,
  });
}
