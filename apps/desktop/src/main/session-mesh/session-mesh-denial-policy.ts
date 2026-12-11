import { FeatureAssignmentDelivery } from "@repo/api/src/types/feature-assignment-delivery";
import { SESSION_MESH_V1_FEATURE_FLAG_KEY } from "@repo/api/src/types/session-mesh-flag";
import { z } from "zod";
import { readDesktopMainFeatureFlagAssignment } from "../auth/desktop-feature-flag-assignment.js";
import type { SessionMeshDenial } from "./session-mesh-delivery-ledger.js";

export const SESSION_MESH_DENIAL_BACKOFF_STEPS_MS: readonly number[] = [
  60_000,
  5 * 60_000,
  15 * 60_000,
  60 * 60_000,
  4 * 60 * 60_000,
  12 * 60 * 60_000,
];

export const SESSION_MESH_DENIAL_JITTER_RATIO = 0.2;

const LAST_STEP = SESSION_MESH_DENIAL_BACKOFF_STEPS_MS.length - 1;

const DENIAL_BODY = z.object({
  success: z.literal(false),
  code: z.literal("session_mesh_disabled"),
});

export const SESSION_MESH_DENIAL_UNCONFIRMED_LAST_STEP = 3;

export const SESSION_MESH_DENIAL_MAX_WAIT_MS =
  sessionMeshDenialMaxWaitMs(LAST_STEP);

export type SessionMeshDenialClock = {
  now: number;
  random?: () => number;
};

function stepDelayMs(step: number): number {
  const index = Math.min(Math.max(Math.trunc(step), 0), LAST_STEP);
  return SESSION_MESH_DENIAL_BACKOFF_STEPS_MS[index];
}

function waitMs(step: number, random: () => number): number {
  const delayMs = stepDelayMs(step);
  if (step <= 0) {
    return delayMs;
  }
  const spreadMs = delayMs * SESSION_MESH_DENIAL_JITTER_RATIO;
  return Math.round(delayMs - spreadMs + random() * 2 * spreadMs);
}

function assignedVerdict(): boolean | undefined {
  const assignment = readDesktopMainFeatureFlagAssignment();
  if (assignment?.delivery !== FeatureAssignmentDelivery.Assigned) {
    return undefined;
  }
  return assignment.flags[SESSION_MESH_V1_FEATURE_FLAG_KEY];
}

export function isSessionMeshAssignmentClosed(): boolean {
  return assignedVerdict() === false;
}

export function isSessionMeshAssignmentOpen(): boolean {
  return assignedVerdict() === true;
}

export function isSessionMeshDenialBody(text: string): boolean {
  try {
    return DENIAL_BODY.safeParse(JSON.parse(text)).success;
  } catch {
    return false;
  }
}

export function escalateSessionMeshDenial(
  previous: SessionMeshDenial | null,
  sourceKey: string,
  clock: SessionMeshDenialClock
): SessionMeshDenial {
  const ceiling = isSessionMeshAssignmentClosed()
    ? LAST_STEP
    : SESSION_MESH_DENIAL_UNCONFIRMED_LAST_STEP;
  const step =
    previous?.sourceKey === sourceKey
      ? Math.min(previous.step + 1, ceiling)
      : 0;
  return {
    sourceKey,
    step,
    retryAt: clock.now + waitMs(step, clock.random ?? Math.random),
  };
}

export function rearmSessionMeshDenial(
  denial: SessionMeshDenial,
  clock: SessionMeshDenialClock
): SessionMeshDenial {
  return {
    ...denial,
    retryAt: clock.now + waitMs(denial.step, clock.random ?? Math.random),
  };
}

export function isSessionMeshProbeDue(
  denial: SessionMeshDenial | null,
  sourceKey: string,
  now: number
): boolean {
  if (denial?.sourceKey !== sourceKey) {
    return true;
  }
  if (now >= denial.retryAt) {
    return true;
  }
  return denial.retryAt - now > sessionMeshDenialMaxWaitMs(denial.step);
}

export function restoreSessionMeshDenial(
  denial: SessionMeshDenial | null | undefined,
  now: number
): SessionMeshDenial | null {
  if (!denial) {
    return null;
  }
  const ceiling = now + sessionMeshDenialMaxWaitMs(denial.step);
  if (denial.retryAt > ceiling) {
    return { ...denial, retryAt: ceiling };
  }
  return denial;
}

export function sessionMeshDenialMaxWaitMs(step: number): number {
  const delayMs = stepDelayMs(step);
  if (step <= 0) {
    return delayMs;
  }
  return delayMs * (1 + SESSION_MESH_DENIAL_JITTER_RATIO);
}
