import { z } from "zod";
import {
  extractApiErrorMessage,
  isAbortTimeoutError,
  unwrapApiResultData,
} from "../util/api-response-utils.js";
import { desktopClientAttributionHeaders } from "../util/desktop-client-attribution-provider.js";

export const ONBOARDING_STATUS_PATH = "/onboarding";
export const ONBOARDING_WIZARD_PATH = "/onboarding";

const REQUEST_TIMEOUT_MS = 10_000;

const onboardingStatusSchema = z.object({
  wizardCompleted: z.boolean(),
});

export type OnboardingStatusFetchResult =
  | { kind: "ok"; wizardCompleted: boolean }
  | {
      kind: "failed";
      reason: OnboardingStatusFailureReason;
      statusCode?: number;
      error: string;
    };

export type OnboardingStatusFailureReason =
  | "request_failed"
  | "http_error"
  | "invalid_response";

export type FetchOnboardingStatusOptions = {
  apiOrigin: string;
  apiKey: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
};

export async function fetchOnboardingStatus(
  options: FetchOnboardingStatusOptions
): Promise<OnboardingStatusFetchResult> {
  const url = new URL(ONBOARDING_STATUS_PATH, options.apiOrigin);
  const fetchFn = options.fetchImpl ?? fetch;

  let response: Response;
  try {
    response = await fetchFn(url.toString(), {
      method: "GET",
      headers: {
        ...desktopClientAttributionHeaders(),
        Accept: "application/json",
        Authorization: `Bearer ${options.apiKey}`,
      },
      signal: AbortSignal.timeout(options.timeoutMs ?? REQUEST_TIMEOUT_MS),
    });
  } catch {
    return {
      kind: "failed",
      reason: "request_failed",
      error: "onboarding status request failed",
    };
  }

  let body: unknown = null;
  let bodyReadTimedOut = false;
  try {
    body = await response.json();
  } catch (error) {
    bodyReadTimedOut = isAbortTimeoutError(error);
    body = null;
  }

  if (!response.ok) {
    return {
      kind: "failed",
      reason: "http_error",
      statusCode: response.status,
      error:
        extractApiErrorMessage(body) ??
        `onboarding status failed (${response.status})`,
    };
  }

  if (bodyReadTimedOut) {
    return {
      kind: "failed",
      reason: "request_failed",
      statusCode: response.status,
      error: "onboarding status request timed out",
    };
  }

  const parsed = onboardingStatusSchema.safeParse(unwrapApiResultData(body));
  if (!parsed.success) {
    return {
      kind: "failed",
      reason: "invalid_response",
      statusCode: response.status,
      error: "onboarding status response is invalid",
    };
  }

  return { kind: "ok", wizardCompleted: parsed.data.wizardCompleted };
}

export type OnboardingPopupDecision = "skip" | "suppress" | "show";

export type ResolveOnboardingPopupDecisionInput = {
  setupComplete: boolean;
  dismissedPermanent: boolean;
  statusResult?: OnboardingStatusFetchResult;
};

export function resolveOnboardingPopupDecision(
  input: ResolveOnboardingPopupDecisionInput
): OnboardingPopupDecision {
  if (!input.setupComplete || input.dismissedPermanent) {
    return "skip";
  }
  if (input.statusResult?.kind === "ok" && input.statusResult.wizardCompleted) {
    return "suppress";
  }
  return "show";
}
