import {
  DESKTOP_AUTHORIZE_QUERY_PARAMS,
  DESKTOP_BOOTSTRAP_SUPPORTED_TRUE,
  decodeDesktopGatewayPublicKey,
} from "@repo/api/src/types/desktop-authorize-url";
import { isAllowedDesktopLoopbackRedirectUri } from "@repo/api/src/types/desktop-loopback-redirect";

export type DesktopAuthorizeParams = {
  codeChallenge: string;
  codeChallengeMethod: string;
  state: string;
  redirectUri: string;
  gatewayId: string;
  gatewayPublicKeyPem: string;
  deviceName: string;
  platform: string;
  bootstrapSupported: boolean;
};

export const DesktopAuthorizeParamError = {
  MissingParams: "missing_params",
  InvalidRedirectUri: "invalid_redirect_uri",
} as const;
export type DesktopAuthorizeParamError =
  (typeof DesktopAuthorizeParamError)[keyof typeof DesktopAuthorizeParamError];

export type ParseDesktopAuthorizeParamsResult =
  | { ok: true; params: DesktopAuthorizeParams }
  | { ok: false; reason: DesktopAuthorizeParamError };

type SearchParamValue = string | string[] | undefined;

function firstValue(value: SearchParamValue): string | null {
  const raw = Array.isArray(value) ? value.at(0) : value;
  if (raw === undefined || raw.trim() === "") {
    return null;
  }
  return raw;
}

export function parseDesktopAuthorizeParams(
  searchParams: Record<string, SearchParamValue>
): ParseDesktopAuthorizeParamsResult {
  const codeChallenge = firstValue(
    searchParams[DESKTOP_AUTHORIZE_QUERY_PARAMS.codeChallenge]
  );
  const codeChallengeMethod = firstValue(
    searchParams[DESKTOP_AUTHORIZE_QUERY_PARAMS.codeChallengeMethod]
  );
  const state = firstValue(searchParams[DESKTOP_AUTHORIZE_QUERY_PARAMS.state]);
  const redirectUri = firstValue(
    searchParams[DESKTOP_AUTHORIZE_QUERY_PARAMS.redirectUri]
  );
  const gatewayId = firstValue(
    searchParams[DESKTOP_AUTHORIZE_QUERY_PARAMS.gatewayId]
  );
  const gatewayPublicKeyParam = firstValue(
    searchParams[DESKTOP_AUTHORIZE_QUERY_PARAMS.gatewayPublicKey]
  );

  if (
    !(
      codeChallenge &&
      codeChallengeMethod &&
      state &&
      redirectUri &&
      gatewayId &&
      gatewayPublicKeyParam
    )
  ) {
    return { ok: false, reason: DesktopAuthorizeParamError.MissingParams };
  }

  const gatewayPublicKeyPem = decodeDesktopGatewayPublicKey(
    gatewayPublicKeyParam
  );
  if (!gatewayPublicKeyPem) {
    return { ok: false, reason: DesktopAuthorizeParamError.MissingParams };
  }

  if (!isAllowedDesktopLoopbackRedirectUri(redirectUri)) {
    return { ok: false, reason: DesktopAuthorizeParamError.InvalidRedirectUri };
  }

  return {
    ok: true,
    params: {
      codeChallenge,
      codeChallengeMethod,
      state,
      redirectUri,
      gatewayId,
      gatewayPublicKeyPem,
      deviceName:
        firstValue(searchParams[DESKTOP_AUTHORIZE_QUERY_PARAMS.deviceName]) ??
        "Unknown device",
      platform:
        firstValue(searchParams[DESKTOP_AUTHORIZE_QUERY_PARAMS.platform]) ??
        "Unknown platform",
      bootstrapSupported:
        firstValue(
          searchParams[DESKTOP_AUTHORIZE_QUERY_PARAMS.bootstrapSupported]
        ) === DESKTOP_BOOTSTRAP_SUPPORTED_TRUE,
    },
  };
}
