import { DesktopDeviceSessionStatus } from "@repo/api/src/types/onboarding";
import { asRecord, stringField } from "../util/api-response-utils.js";

const START_PATH = "/desktop/device-onboarding/start";
const POLL_PATH = "/desktop/device-onboarding/poll";

const DESKTOP_SECURITY_UPGRADE_PROTOCOL_VERSION = 1;

const DEFAULT_POLL_INTERVAL_SECONDS = 5;

export type DeviceOnboardingStartInput = {
  apiOrigin: string;
  webAppOrigin: string;
  gatewayId: string;
  gatewayPublicKeyPem: string;
  machineName: string;
  platform: string;
  desktopVersion: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
};

export type DeviceOnboardingStart = {
  deviceSessionId: string;
  deviceSessionSecret: string;
  userCode: string;
  verificationUrl: string;
  expiresAt: string;
  pollIntervalSeconds: number;
};

export type DeviceOnboardingPollInput = {
  apiOrigin: string;
  deviceSessionId: string;
  deviceSessionSecret: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
};

export type DeviceOnboardingApproved = {
  status: typeof DesktopDeviceSessionStatus.Approved;
  onboardingAttemptId: string;
  webAppOrigin: string;
  expiresAt: string;
};

export type DeviceOnboardingPoll =
  | { status: typeof DesktopDeviceSessionStatus.Pending }
  | DeviceOnboardingApproved
  | { status: typeof DesktopDeviceSessionStatus.Denied }
  | { status: typeof DesktopDeviceSessionStatus.Expired };

export type DeviceOnboardingError =
  | "bad_request"
  | "invalid"
  | "rate_limited"
  | "unavailable"
  | "network";

export type DeviceOnboardingResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: DeviceOnboardingError; retryable: boolean };

export function startDeviceOnboarding(
  input: DeviceOnboardingStartInput
): Promise<DeviceOnboardingResult<DeviceOnboardingStart>> {
  return postDeviceOnboarding({
    apiOrigin: input.apiOrigin,
    path: START_PATH,
    body: {
      webAppOrigin: input.webAppOrigin,
      gatewayId: input.gatewayId,
      gatewayPublicKeyPem: input.gatewayPublicKeyPem,
      machineName: input.machineName,
      platform: input.platform,
      desktopVersion: input.desktopVersion,
      desktopSecurityUpgradeProtocolVersion:
        DESKTOP_SECURITY_UPGRADE_PROTOCOL_VERSION,
    },
    fetchImpl: input.fetchImpl,
    signal: input.signal,
    parse: parseStart,
  });
}

export function pollDeviceOnboarding(
  input: DeviceOnboardingPollInput
): Promise<DeviceOnboardingResult<DeviceOnboardingPoll>> {
  return postDeviceOnboarding({
    apiOrigin: input.apiOrigin,
    path: POLL_PATH,
    body: {
      deviceSessionId: input.deviceSessionId,
      deviceSessionSecret: input.deviceSessionSecret,
    },
    fetchImpl: input.fetchImpl,
    signal: input.signal,
    parse: parsePoll,
  });
}

type PostDeviceOnboardingInput<T> = {
  apiOrigin: string;
  path: string;
  body: Record<string, unknown>;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  parse: (body: unknown) => T | null;
};

async function postDeviceOnboarding<T>(
  input: PostDeviceOnboardingInput<T>
): Promise<DeviceOnboardingResult<T>> {
  let url: URL;
  try {
    url = new URL(input.path, input.apiOrigin);
  } catch {
    return { ok: false, error: "network", retryable: false };
  }

  const fetchFn = input.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchFn(url.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input.body),
      ...(input.signal ? { signal: input.signal } : {}),
    });
  } catch {
    return { ok: false, error: "network", retryable: true };
  }

  let parsedBody: unknown = null;
  try {
    parsedBody = await response.json();
  } catch {
    parsedBody = null;
  }

  if (!response.ok) {
    return { ok: false, ...mapErrorResponse(response.status, parsedBody) };
  }

  const value = input.parse(parsedBody);
  if (value === null) {
    return { ok: false, error: "invalid", retryable: false };
  }
  return { ok: true, value };
}

function mapErrorResponse(
  status: number,
  body: unknown
): { error: DeviceOnboardingError; retryable: boolean } {
  const record = asRecord(body);
  const contractRetryable =
    typeof record.retryable === "boolean" ? record.retryable : undefined;

  switch (status) {
    case 400:
      return { error: "bad_request", retryable: contractRetryable ?? false };
    case 401:
      return { error: "invalid", retryable: contractRetryable ?? false };
    case 429:
      return { error: "rate_limited", retryable: contractRetryable ?? true };
    case 408:
    case 503:
      return { error: "unavailable", retryable: contractRetryable ?? true };
    default:
      return {
        error: "unavailable",
        retryable: contractRetryable ?? status >= 500,
      };
  }
}

function parseStart(body: unknown): DeviceOnboardingStart | null {
  const record = asRecord(body);
  const deviceSessionId = stringField(record.deviceSessionId);
  const deviceSessionSecret = stringField(record.deviceSessionSecret);
  const verificationUrl = stringField(record.verificationUrl);
  const expiresAt = stringField(record.expiresAt);
  if (
    !(deviceSessionId && deviceSessionSecret && verificationUrl && expiresAt)
  ) {
    return null;
  }
  const pollIntervalSeconds =
    typeof record.pollIntervalSeconds === "number" &&
    record.pollIntervalSeconds > 0
      ? record.pollIntervalSeconds
      : DEFAULT_POLL_INTERVAL_SECONDS;
  return {
    deviceSessionId,
    deviceSessionSecret,
    userCode: stringField(record.userCode),
    verificationUrl,
    expiresAt,
    pollIntervalSeconds,
  };
}

function parsePoll(body: unknown): DeviceOnboardingPoll | null {
  const record = asRecord(body);
  switch (record.status) {
    case DesktopDeviceSessionStatus.Pending:
      return { status: DesktopDeviceSessionStatus.Pending };
    case DesktopDeviceSessionStatus.Denied:
      return { status: DesktopDeviceSessionStatus.Denied };
    case DesktopDeviceSessionStatus.Expired:
      return { status: DesktopDeviceSessionStatus.Expired };
    case DesktopDeviceSessionStatus.Approved: {
      const onboardingAttemptId = stringField(record.onboardingAttemptId);
      const webAppOrigin = stringField(record.webAppOrigin);
      const expiresAt = stringField(record.expiresAt);
      if (!(onboardingAttemptId && webAppOrigin && expiresAt)) {
        return null;
      }
      return {
        status: DesktopDeviceSessionStatus.Approved,
        onboardingAttemptId,
        webAppOrigin,
        expiresAt,
      };
    }
    default:
      return null;
  }
}
