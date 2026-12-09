import type { JsonObject } from "@repo/api/src/types/common";
import type {
  ComputeTargetServerCapabilities,
  RegisterComputeTargetInput,
} from "@repo/api/src/types/compute-target";
import { COMPUTE_TARGET_REGISTRATION_INTERVAL_MS } from "@repo/api/src/types/compute-target-heartbeat";
import { z } from "zod";
import {
  CloudSocketDegradedReason,
  CloudSocketError,
  CloudSocketState,
} from "../../shared/cloud-socket-error.js";
import type {
  DesktopPopHeaders,
  DesktopPopSigningRequest,
} from "../auth/desktop-pop.js";
import {
  type DesktopAccountAdmission,
  isSameDesktopAccountAdmission,
} from "../session/desktop-account-admission.js";
import type { ApiKeyStore } from "../settings/api-key-store.js";
import { desktopClientAttributionHeaders } from "../util/desktop-client-attribution-provider.js";
import type { CloudSocketStatus } from "./cloud-protocol.js";

const REGISTER_REQUEST: DesktopPopSigningRequest = {
  method: "POST",
  pathname: "/compute-targets/register",
};
const REGISTER_TIMEOUT_MS = 15_000;

const HTTP_UNAUTHORIZED = 401;
const HTTP_CONFLICT = 409;
const HTTP_SERVER_ERROR = 500;

const TRANSIENT_CLIENT_ERRORS: ReadonlySet<number> = new Set([408, 429]);

const REFUSALS_BEFORE_HANDSHAKE_REFUSED = 3;

const registerResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({
    id: z.string().min(1),
    serverCapabilities: z.unknown().optional(),
  }),
});

export const ComputeTargetRegistrationFailure = {
  GatewayConflict: "gateway_conflict",
  Unauthorized: "unauthorized",
  Refused: "refused",
} as const;
export type ComputeTargetRegistrationFailure =
  (typeof ComputeTargetRegistrationFailure)[keyof typeof ComputeTargetRegistrationFailure];

export const ComputeTargetCredentialKind = {
  Session: "session",
  ApiKey: "apiKey",
} as const;
export type ComputeTargetCredentialKind =
  (typeof ComputeTargetCredentialKind)[keyof typeof ComputeTargetCredentialKind];

type ComputeTargetRegistrationBody = Pick<
  RegisterComputeTargetInput,
  "machineName" | "platform" | "pluginVersion" | "gatewayId"
> & { capabilities: JsonObject };

export type ComputeTargetApiKeyAuth = {
  apiKey: string;
  popHeaders?: DesktopPopHeaders;
};

export type ComputeTargetRegistrarOptions = {
  getAccessToken: () => Promise<string | null>;
  getApiOrigin: () => string;

  onUnauthorized: (rejectedToken: string) => void;

  getAccountAdmission?: () => DesktopAccountAdmission | null;
  getMachineIdentityDigest?: (
    account: DesktopAccountAdmission
  ) => Promise<string | undefined>;

  getApiKeyAuth?: (
    request: DesktopPopSigningRequest
  ) => Promise<ComputeTargetApiKeyAuth | null>;

  getApiKeyDiagnostic?: () => ReturnType<ApiKeyStore["getApiKeyDiagnostic"]>;
  getRegistrationBody: () => ComputeTargetRegistrationBody;

  onRegistered: (
    targetId: string,
    serverCapabilities: ComputeTargetServerCapabilities | undefined
  ) => void;
  onStatusChange: (status: CloudSocketStatus) => void;
  onRefused?: (
    failure: ComputeTargetRegistrationFailure,
    httpStatus: number,
    credentialKind: ComputeTargetCredentialKind
  ) => void;

  transportFailureStatus?: (
    cause: string,
    previous: CloudSocketStatus
  ) => CloudSocketStatus;

  gatewayConflictStatus?: CloudSocketStatus;
  logWarning: (message: string) => void;
  fetchImpl?: typeof fetch;
  refreshMs?: number;
};

type RegistrationCredential =
  | { kind: typeof ComputeTargetCredentialKind.Session; token: string }
  | ({
      kind: typeof ComputeTargetCredentialKind.ApiKey;
    } & ComputeTargetApiKeyAuth);

export class ComputeTargetRegistrar {
  private readonly options: ComputeTargetRegistrarOptions;
  private status: CloudSocketStatus = { state: CloudSocketState.Idle };
  private timer: NodeJS.Timeout | null = null;

  private generation = 0;
  private inFlight: Promise<void> | null = null;
  private refusalStreak = 0;

  constructor(options: ComputeTargetRegistrarOptions) {
    this.options = options;
  }

  getStatus(): CloudSocketStatus {
    return this.status;
  }

  restart(): void {
    this.halt();
    this.setStatus({ state: CloudSocketState.Idle });
    const refreshMs =
      this.options.refreshMs ?? COMPUTE_TARGET_REGISTRATION_INTERVAL_MS;
    this.timer = setInterval(() => {
      this.register().catch(this.logFailure);
    }, refreshMs);
    this.timer.unref();
    this.register().catch(this.logFailure);
  }

  stop(status: CloudSocketStatus = { state: CloudSocketState.Idle }): void {
    this.halt();
    this.setStatus(status);
  }

  async settled(): Promise<void> {
    await this.inFlight;
  }

  private halt(): void {
    this.generation += 1;
    this.refusalStreak = 0;
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private readonly logFailure = (error: unknown): void => {
    this.options.logWarning(
      `compute target registration failed: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  };

  private register(): Promise<void> {
    const generation = this.generation;
    const attempt = this.registerOnce(generation).finally(() => {
      if (this.inFlight === attempt) {
        this.inFlight = null;
      }
    });
    this.inFlight = attempt;
    return attempt;
  }

  private async registerOnce(generation: number): Promise<void> {
    const admission = this.options.getAccountAdmission?.() ?? null;
    if (this.options.getAccountAdmission && admission === null) {
      this.setStatus({ state: CloudSocketState.Idle });
      return;
    }
    const apiOrigin = this.options.getApiOrigin();
    const isCurrent = () =>
      this.isCurrent(generation, admission) &&
      this.options.getApiOrigin() === apiOrigin;
    const credential = await this.resolveCredential(isCurrent);
    if (credential === null || !isCurrent()) {
      return;
    }
    let response: Response;
    try {
      const body = this.options.getRegistrationBody();
      const machineIdentityDigest =
        admission && body.gatewayId
          ? await this.options
              .getMachineIdentityDigest?.(admission)
              .catch(() => undefined)
          : undefined;
      if (!isCurrent()) {
        return;
      }
      response = await this.post(
        apiOrigin,
        credential,
        body,
        machineIdentityDigest
      );
    } catch (error) {
      if (isCurrent()) {
        this.logFailure(error);
        this.applyTransportFailure(
          error instanceof Error ? error.message : String(error)
        );
      }
      return;
    }
    if (!isCurrent()) {
      return;
    }
    if (!response.ok) {
      this.applyRefusal(response.status, credential);
      return;
    }
    const parsed = registerResponseSchema.parse(await response.json());
    if (!isCurrent()) {
      return;
    }
    this.refusalStreak = 0;
    const { id, serverCapabilities } = parsed.data;
    this.options.onRegistered(id, parseServerCapabilities(serverCapabilities));
    this.setStatus({
      state: CloudSocketState.Online,
      targetId: id,
      mintingApiOrigin: apiOrigin,
    });
  }

  private isCurrent(
    generation: number,
    admission: DesktopAccountAdmission | null
  ): boolean {
    if (generation !== this.generation) {
      return false;
    }
    const getAdmission = this.options.getAccountAdmission;
    return (
      !getAdmission || isSameDesktopAccountAdmission(admission, getAdmission())
    );
  }

  private async resolveCredential(
    isCurrent: () => boolean
  ): Promise<RegistrationCredential | null> {
    const token = await this.options.getAccessToken();
    if (!isCurrent()) {
      return null;
    }
    if (token !== null) {
      return { kind: ComputeTargetCredentialKind.Session, token };
    }
    const apiKeyAuth =
      (await this.options.getApiKeyAuth?.(REGISTER_REQUEST)) ?? null;
    if (!isCurrent()) {
      return null;
    }
    if (apiKeyAuth !== null) {
      return { kind: ComputeTargetCredentialKind.ApiKey, ...apiKeyAuth };
    }
    if (this.options.getApiKeyDiagnostic?.() === "undecryptable") {
      this.options.logWarning(CloudSocketError.DecryptionFailed);
      this.setStatus({
        state: CloudSocketState.Degraded,
        error: CloudSocketError.DecryptionFailed,
      });
    } else {
      this.setStatus({ state: CloudSocketState.Idle });
    }
    return null;
  }

  private post(
    apiOrigin: string,
    credential: RegistrationCredential,
    body: ComputeTargetRegistrationBody,
    machineIdentityDigest: string | undefined
  ): Promise<Response> {
    const url = new URL(REGISTER_REQUEST.pathname, apiOrigin);
    const bearer =
      credential.kind === ComputeTargetCredentialKind.Session
        ? credential.token
        : credential.apiKey;
    const popHeaders =
      credential.kind === ComputeTargetCredentialKind.ApiKey
        ? (credential.popHeaders ?? {})
        : {};
    return (this.options.fetchImpl ?? fetch)(url, {
      method: REGISTER_REQUEST.method,
      headers: {
        ...desktopClientAttributionHeaders(),
        ...popHeaders,
        authorization: `Bearer ${bearer}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        ...body,
        ...(machineIdentityDigest ? { machineIdentityDigest } : {}),
        supportedOperations: [],
      }),
      signal: AbortSignal.timeout(REGISTER_TIMEOUT_MS),
    });
  }

  private applyRefusal(
    httpStatus: number,
    credential: RegistrationCredential
  ): void {
    if (
      httpStatus >= HTTP_SERVER_ERROR ||
      TRANSIENT_CLIENT_ERRORS.has(httpStatus)
    ) {
      this.logFailure(new Error(`server answered ${httpStatus}`));
      this.applyTransportFailure(String(httpStatus));
      return;
    }
    if (httpStatus === HTTP_UNAUTHORIZED) {
      this.refusalStreak = 0;
      if (credential.kind === ComputeTargetCredentialKind.Session) {
        this.options.onUnauthorized(credential.token);
      }
      this.degrade(
        ComputeTargetRegistrationFailure.Unauthorized,
        httpStatus,
        credential.kind
      );
      return;
    }
    const conflictStatus = this.options.gatewayConflictStatus;
    if (httpStatus === HTTP_CONFLICT && conflictStatus === undefined) {
      this.refusalStreak = 0;
      this.degrade(
        ComputeTargetRegistrationFailure.GatewayConflict,
        httpStatus,
        credential.kind
      );
      return;
    }
    this.refusalStreak += 1;
    this.reportRefusal(
      httpStatus === HTTP_CONFLICT
        ? ComputeTargetRegistrationFailure.GatewayConflict
        : ComputeTargetRegistrationFailure.Refused,
      httpStatus,
      credential.kind
    );
    if (this.refusalStreak >= REFUSALS_BEFORE_HANDSHAKE_REFUSED) {
      this.halt();
      this.setStatus({
        state: CloudSocketState.Degraded,
        error: CloudSocketError.HandshakeRefused,
        reason: CloudSocketDegradedReason.HandshakeRefused,
      });
      return;
    }
    if (httpStatus === HTTP_CONFLICT && conflictStatus !== undefined) {
      this.setStatus(conflictStatus);
    }
  }

  private applyTransportFailure(cause: string): void {
    this.refusalStreak = 0;
    const status = this.options.transportFailureStatus?.(cause, this.status);
    if (status !== undefined) {
      this.setStatus(status);
    }
  }

  private degrade(
    failure: ComputeTargetRegistrationFailure,
    httpStatus: number,
    credentialKind: ComputeTargetCredentialKind
  ): void {
    this.reportRefusal(failure, httpStatus, credentialKind);
    this.setStatus({ state: CloudSocketState.Degraded, error: failure });
  }

  private reportRefusal(
    failure: ComputeTargetRegistrationFailure,
    httpStatus: number,
    credentialKind: ComputeTargetCredentialKind
  ): void {
    this.options.logWarning(
      `compute target registration refused: ${failure} (${httpStatus})`
    );
    this.options.onRefused?.(failure, httpStatus, credentialKind);
  }

  private setStatus(status: CloudSocketStatus): void {
    this.status = status;
    this.options.onStatusChange(status);
  }
}

export function parseServerCapabilities(
  value: unknown
): ComputeTargetServerCapabilities | undefined {
  if (!value || typeof value !== "object") {
    return undefined;
  }
  const parsed: ComputeTargetServerCapabilities = {};
  for (const flag of SERVER_CAPABILITY_FLAGS) {
    if (Reflect.get(value, flag) === true) {
      parsed[flag] = true;
    }
  }
  return Object.keys(parsed).length > 0 ? parsed : undefined;
}

const SERVER_CAPABILITY_FLAG_SET: Record<
  Exclude<keyof ComputeTargetServerCapabilities, "computeTargetSigning">,
  true
> = {
  agentSessionSync: true,
  agentSessionSyncCompression: true,

  agentSessionSyncActivityChunking: true,
  agentSessionSyncPrRefChunking: true,
  agentSessionSyncMonitoredActivity: true,

  agentSessionSyncSpanExtent: true,
  agentSessionSyncHumanTurnTimestamps: true,
  agentSessionSyncAgentTurnTimestamps: true,

  agentSessionSyncTokenEventOwner: true,

  agentSessionSyncOperationEvidencePaging: true,
  agentSessionSyncOperationEvidenceUnboundedPaging: true,
  agentSessionSyncAttributionV1: true,
};

const SERVER_CAPABILITY_FLAGS = Object.keys(
  SERVER_CAPABILITY_FLAG_SET
) as (keyof typeof SERVER_CAPABILITY_FLAG_SET)[];
