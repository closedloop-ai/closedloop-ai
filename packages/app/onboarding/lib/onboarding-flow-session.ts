import { FirstOrgUserValue } from "@repo/api/src/types/onboarding-analytics";
import { OnboardingPhase } from "@repo/api/src/types/onboarding-phase";

export type OnboardingFlowSession = {
  flowId: string;
  startedAtMs: number | null;
  skippedSteps: readonly OnboardingPhase[];
  firstOrgUser?: typeof FirstOrgUserValue.True | typeof FirstOrgUserValue.False;
};

const STORAGE_KEY = "closedloop.onboarding.flow-session";

let inMemorySession: OnboardingFlowSession | null = null;

export function readOnboardingFlowSession(): OnboardingFlowSession | null {
  const stored = readStoredSession();
  return stored ?? inMemorySession;
}

export function startOnboardingFlowSession(
  nowMs: number
): OnboardingFlowSession {
  const session: OnboardingFlowSession = {
    flowId: globalThis.crypto.randomUUID(),
    skippedSteps: [],
    startedAtMs: nowMs,
  };
  writeSession(session);
  return session;
}

export function ensureOnboardingFlowSession(): OnboardingFlowSession {
  const existing = readOnboardingFlowSession();
  if (existing) {
    return existing;
  }
  const session: OnboardingFlowSession = {
    flowId: globalThis.crypto.randomUUID(),
    skippedSteps: [],
    startedAtMs: null,
  };
  writeSession(session);
  return session;
}

export function recordOnboardingStepSkipped(step: OnboardingPhase): void {
  const session = ensureOnboardingFlowSession();
  if (session.skippedSteps.includes(step)) {
    return;
  }
  writeSession({ ...session, skippedSteps: [...session.skippedSteps, step] });
}

export function recordOnboardingFirstOrgUser(
  firstOrgUser: NonNullable<OnboardingFlowSession["firstOrgUser"]>
): void {
  writeSession({ ...ensureOnboardingFlowSession(), firstOrgUser });
}

export function endOnboardingFlowSession(): OnboardingFlowSession {
  const session = ensureOnboardingFlowSession();
  inMemorySession = null;
  try {
    globalThis.sessionStorage?.removeItem(STORAGE_KEY);
  } catch {}
  return session;
}

export function resetOnboardingFlowSessionForTests(): void {
  inMemorySession = null;
  try {
    globalThis.sessionStorage?.removeItem(STORAGE_KEY);
  } catch {}
}

function writeSession(session: OnboardingFlowSession): void {
  inMemorySession = session;
  try {
    globalThis.sessionStorage?.setItem(STORAGE_KEY, JSON.stringify(session));
  } catch {}
}

function readStoredSession(): OnboardingFlowSession | null {
  try {
    const raw = globalThis.sessionStorage?.getItem(STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    if (!isFlowSession(parsed)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

const ONBOARDING_PHASE_VALUES: ReadonlySet<string> = new Set(
  Object.values(OnboardingPhase)
);

function isFlowSession(value: unknown): value is OnboardingFlowSession {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.flowId === "string" &&
    (record.startedAtMs === null || typeof record.startedAtMs === "number") &&
    Array.isArray(record.skippedSteps) &&
    record.skippedSteps.every(
      (step) => typeof step === "string" && ONBOARDING_PHASE_VALUES.has(step)
    ) &&
    (record.firstOrgUser === undefined ||
      record.firstOrgUser === FirstOrgUserValue.True ||
      record.firstOrgUser === FirstOrgUserValue.False)
  );
}
