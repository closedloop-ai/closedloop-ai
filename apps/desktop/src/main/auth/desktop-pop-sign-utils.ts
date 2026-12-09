import type { GatewaySigningKeyResult } from "../command-signing/gateway-signing-key-store.js";
import { gatewayLog } from "../logging/gateway-logger.js";
import type { ApiKeyProvenance } from "../settings/api-key-store.js";
import {
  type DesktopPopHeaders,
  type DesktopPopSigner,
  type DesktopPopSigningRequest,
  DesktopPopUnavailableError,
  getDesktopPopUnavailableReason,
  signDesktopPopHeaders,
} from "./desktop-pop.js";

export type DesktopPopUnavailableReporter = (
  surface: string,
  reason: string
) => void;

export type BuildManagedDesktopPopHeadersOptions = {
  apiKeyProvenance: ApiKeyProvenance;
  signDesktopRequest?: DesktopPopSigner;
  request: DesktopPopSigningRequest;
  surface: string;
  unavailableMessage: string;
  onUnavailable?: DesktopPopUnavailableReporter;
};

export async function buildManagedDesktopPopHeaders(
  options: BuildManagedDesktopPopHeadersOptions
): Promise<DesktopPopHeaders | undefined> {
  if (
    options.apiKeyProvenance !== "DESKTOP_MANAGED" ||
    !options.signDesktopRequest
  ) {
    return undefined;
  }

  let reason = "sign_failed_or_null";
  try {
    const headers = await options.signDesktopRequest(options.request);
    if (headers) {
      return headers;
    }
  } catch (error) {
    reason = getDesktopPopUnavailableReason(error);
  }

  gatewayLog.warn("desktop-pop", options.unavailableMessage);
  options.onUnavailable?.(options.surface, reason);
  return undefined;
}

export function signDesktopRequestWithStoredKey(options: {
  request: DesktopPopSigningRequest;
  gatewayId: string;
  loadKeyPair: (gatewayId: string) => GatewaySigningKeyResult;
}): DesktopPopHeaders {
  const keyPair = options.loadKeyPair(options.gatewayId);
  if (!keyPair.ok) {
    throw new DesktopPopUnavailableError(keyPair.reason);
  }
  try {
    return signDesktopPopHeaders({
      ...options.request,
      gatewayId: options.gatewayId,
      privateKeyPkcs8Pem: keyPair.keyPair.privateKeyPkcs8Pem,
    });
  } catch {
    throw new DesktopPopUnavailableError("sign_failed");
  }
}
