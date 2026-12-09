import { AuthOutcome, AuthReason } from "@closedloop-ai/telemetry-contract/app";
import {
  CloudSocketError,
  CloudSocketState,
} from "../../shared/cloud-socket-error.js";
import { GATEWAY_PROTOCOL_VERSION } from "../../shared/contracts.js";
import { resolveDesktopCloudCredential } from "../auth/desktop-cloud-credential.js";
import type {
  DesktopPopSigner,
  DesktopPopSigningRequest,
} from "../auth/desktop-pop.js";
import {
  buildManagedDesktopPopHeaders,
  type DesktopPopUnavailableReporter,
} from "../auth/desktop-pop-sign-utils.js";
import { gatewayLog } from "../logging/gateway-logger.js";
import type { DesktopAccountAdmission } from "../session/desktop-account-admission.js";
import type { ApiKeyStore } from "../settings/api-key-store.js";
import { normalizeAndValidateOrigin } from "../settings/origin-policy.js";
import type { DesktopAuthFailureEventInput } from "./auth-failure-telemetry.js";
import {
  cloudConnectionDroppedError,
  cloudConnectionFailedError,
} from "./cloud-connection-failure.js";
import type { CloudSocketStatus } from "./cloud-protocol.js";
import {
  type ComputeTargetApiKeyAuth,
  ComputeTargetCredentialKind,
  ComputeTargetRegistrar,
  type ComputeTargetRegistrarOptions,
  ComputeTargetRegistrationFailure,
} from "./compute-target-registrar.js";
import { registrationMachineIdentityDigest } from "./registration-machine-identity.js";

export type ElectronComputeTargetRegistrarDeps = {
  getAccessTokenIssuedBy: (origin: string) => Promise<string | null>;
  onUnauthorized: (rejectedToken: string) => void;
  getApiOrigin: () => string;
  getAccountAdmission: () => DesktopAccountAdmission | null;
  getMachineIdentityDigest?: ComputeTargetRegistrarOptions["getMachineIdentityDigest"];
  apiKeyStore: Pick<
    ApiKeyStore,
    "getApiKey" | "getApiKeyDiagnostic" | "getApiKeyProvenance"
  >;
  signDesktopRequest: DesktopPopSigner;
  onDesktopPopUnavailable: DesktopPopUnavailableReporter;
  getGatewayId: () => string | null;
  machineName: string;
  pluginVersion: string | undefined;
  desktopClientVersion: string;
  reportAuthFailure: (input: DesktopAuthFailureEventInput) => void;
  onRegistered: ComputeTargetRegistrarOptions["onRegistered"];
  onStatusChange: (status: CloudSocketStatus) => void;

  onConnectionLost: (reason: string) => void;
  fetchImpl?: typeof fetch;
};

/** Compose the Electron registrar with the real process-local identity probe. */
export function createDesktopRegistration(
  deps: Omit<ElectronComputeTargetRegistrarDeps, "getMachineIdentityDigest">
): ComputeTargetRegistrar {
  return createElectronComputeTargetRegistrar({
    ...deps,
    getMachineIdentityDigest: registrationMachineIdentityDigest,
  });
}

export function createElectronComputeTargetRegistrar(
  deps: ElectronComputeTargetRegistrarDeps
): ComputeTargetRegistrar {
  let lastStatus: CloudSocketStatus = { state: CloudSocketState.Idle };
  let apiKeyRejectionReported = false;
  return new ComputeTargetRegistrar({
    getAccessToken: async () =>
      (
        await resolveDesktopCloudCredential({
          getAccessToken: () =>
            deps.getAccessTokenIssuedBy(
              normalizeAndValidateOrigin(deps.getApiOrigin())
            ),
        })
      )?.token ?? null,
    getApiOrigin: deps.getApiOrigin,
    onUnauthorized: deps.onUnauthorized,
    getAccountAdmission: deps.getAccountAdmission,
    getMachineIdentityDigest: deps.getMachineIdentityDigest,
    getApiKeyAuth: (request) => resolveApiKeyAuth(deps, request),
    getApiKeyDiagnostic: () => deps.apiKeyStore.getApiKeyDiagnostic(),
    getRegistrationBody: () => ({
      machineName: deps.machineName,
      platform: process.platform,
      capabilities: {
        desktopClientVersion: deps.desktopClientVersion,
        gatewayProtocolVersion: GATEWAY_PROTOCOL_VERSION,
      },
      pluginVersion: deps.pluginVersion,

      gatewayId: deps.getGatewayId(),
    }),
    onRegistered: deps.onRegistered,
    onRefused: (failure, _httpStatus, credentialKind) => {
      if (
        failure === ComputeTargetRegistrationFailure.Unauthorized &&
        credentialKind === ComputeTargetCredentialKind.ApiKey &&
        !apiKeyRejectionReported
      ) {
        apiKeyRejectionReported = true;
        deps.reportAuthFailure({
          outcome: AuthOutcome.PairingRejected,
          reason: AuthReason.RelayRejectedCredential,
        });
      }

      if (failure === ComputeTargetRegistrationFailure.GatewayConflict) {
        deps.reportAuthFailure({
          outcome: AuthOutcome.PairingRejected,
          reason: AuthReason.NoRejectionReason,
        });
      }
    },
    transportFailureStatus: (cause, previous) => ({
      state: CloudSocketState.Degraded,
      error:
        previous.state === CloudSocketState.Online
          ? cloudConnectionDroppedError(cause)
          : cloudConnectionFailedError(cause),
    }),
    gatewayConflictStatus: {
      state: CloudSocketState.Degraded,
      error: GATEWAY_CONFLICT_DEGRADED_MESSAGE,
    },
    onStatusChange: (status) => {
      const previous = lastStatus;
      lastStatus = status;

      if (!isUnauthorizedStatus(status)) {
        apiKeyRejectionReported = false;
      }

      if (isSameStatus(previous, status)) {
        return;
      }
      deps.onStatusChange(status);
      if (status.state !== CloudSocketState.Degraded) {
        return;
      }

      if (status.error === CloudSocketError.DecryptionFailed) {
        deps.reportAuthFailure({
          outcome: AuthOutcome.PairingRejected,
          reason: AuthReason.CredentialUnreadable,
        });
      }
      if (previous.state === CloudSocketState.Online) {
        deps.onConnectionLost(status.error);
      }
    },
    logWarning: (message) => gatewayLog.warn("compute-target", message),
    fetchImpl: deps.fetchImpl,
  });
}

function isSameStatus(
  previous: CloudSocketStatus,
  next: CloudSocketStatus
): boolean {
  switch (previous.state) {
    case CloudSocketState.Idle:
      return next.state === CloudSocketState.Idle;
    case CloudSocketState.Online:
      return (
        next.state === CloudSocketState.Online &&
        previous.targetId === next.targetId &&
        previous.mintingApiOrigin === next.mintingApiOrigin
      );
    case CloudSocketState.Degraded:
      return (
        next.state === CloudSocketState.Degraded &&
        previous.error === next.error &&
        previous.reason === next.reason
      );
    case CloudSocketState.Disabled:
      return (
        next.state === CloudSocketState.Disabled &&
        previous.reason === next.reason
      );
    default: {
      const unhandled: never = previous;
      return unhandled;
    }
  }
}

async function resolveApiKeyAuth(
  deps: ElectronComputeTargetRegistrarDeps,
  request: DesktopPopSigningRequest
): Promise<ComputeTargetApiKeyAuth | null> {
  const apiKey = deps.apiKeyStore.getApiKey();
  if (!apiKey) {
    return null;
  }
  const popHeaders = await buildManagedDesktopPopHeaders({
    apiKeyProvenance: deps.apiKeyStore.getApiKeyProvenance() ?? "USER_CREATED",
    signDesktopRequest: deps.signDesktopRequest,
    request,
    surface: request.pathname,
    unavailableMessage:
      "PoP signing unavailable for compute-target registration; continuing bearer-only compatibility mode",
    onUnavailable: deps.onDesktopPopUnavailable,
  });
  return popHeaders ? { apiKey, popHeaders } : { apiKey };
}

export const GATEWAY_CONFLICT_DEGRADED_MESSAGE =
  "Cloud closed the connection during the handshake without saying why. Reconnecting — if this keeps happening, another machine may be registered with the same gateway ID.";

function isUnauthorizedStatus(status: CloudSocketStatus): boolean {
  return (
    status.state === CloudSocketState.Degraded &&
    status.error === ComputeTargetRegistrationFailure.Unauthorized
  );
}
