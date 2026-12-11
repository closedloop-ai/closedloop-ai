"use client";

import type { OnboardingEvent } from "@repo/api/src/types/onboarding-events";
import { ApiError } from "../../shared/api/api-error";

const COMMAND_REFUSED_STATUS = 400;

const refusedEvents = new Set<OnboardingEvent>();

export function isGuidedOnboardingCommandRefusal(error: unknown): boolean {
  return error instanceof ApiError && error.status === COMMAND_REFUSED_STATUS;
}

export function markGuidedOnboardingEventRefused(event: OnboardingEvent): void {
  refusedEvents.add(event);
}

export function isGuidedOnboardingEventRefused(
  event: OnboardingEvent
): boolean {
  return refusedEvents.has(event);
}

export function clearGuidedOnboardingEventRefusals(): void {
  refusedEvents.clear();
}

export function isGuidedOnboardingTransportFailure(error: unknown): boolean {
  return error instanceof ApiError && !error.isClientError();
}
