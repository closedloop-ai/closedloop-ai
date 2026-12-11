import { z } from "zod";
import {
  AccountProvider,
  createInitialOnboardingState,
  isPhaseReachableOnHost,
  type OnboardingHost,
  type OnboardingMachineState,
  OnboardingPhase,
} from "./onboarding-phase.ts";
import { isReachableOnboardingState } from "./onboarding-reachability.ts";

export const ONBOARDING_STATE_VERSION = 1;

const ONBOARDING_PHASE_VALUES = Object.values(OnboardingPhase) as [
  OnboardingPhase,
  ...OnboardingPhase[],
];
const ACCOUNT_PROVIDER_VALUES = Object.values(AccountProvider) as [
  AccountProvider,
  ...AccountProvider[],
];

const phaseSchema = z.enum(ONBOARDING_PHASE_VALUES);
const accountProviderSchema = z.enum(ACCOUNT_PROVIDER_VALUES);

export const persistedOnboardingStateSchema = z
  .object({
    version: z.literal(ONBOARDING_STATE_VERSION),
    phase: phaseSchema,
    history: z.array(phaseSchema),
    accountProvider: accountProviderSchema.nullable().default(null),
    resuming: z.boolean(),
    organizationEstablished: z.boolean().default(false),
  })
  .strict();

export type PersistedOnboardingState = z.infer<
  typeof persistedOnboardingStateSchema
>;

const _persistedKeysCovered: Record<
  keyof PersistedOnboardingState,
  z.ZodTypeAny
> = persistedOnboardingStateSchema.shape;

export const readableOnboardingStateSchema = z.object(
  persistedOnboardingStateSchema.shape
);

export const OnboardingRestoreOutcome = {
  Restored: "restored",
  Absent: "absent",
  Unreadable: "unreadable",
  UnreachableOnHost: "unreachable_on_host",
  UnreachableState: "unreachable_state",
} as const;
export type OnboardingRestoreOutcome =
  (typeof OnboardingRestoreOutcome)[keyof typeof OnboardingRestoreOutcome];

export type OnboardingRestoreResult = {
  state: OnboardingMachineState;
  outcome: OnboardingRestoreOutcome;
};

export function serializeOnboardingState(
  state: OnboardingMachineState
): PersistedOnboardingState {
  return {
    version: ONBOARDING_STATE_VERSION,
    phase: state.phase,
    history: [...state.history],
    accountProvider: state.accountProvider,
    resuming: state.resuming,
    organizationEstablished: state.organizationEstablished,
  };
}

export function restoreOnboardingState(
  raw: unknown,
  host: OnboardingHost
): OnboardingRestoreResult {
  if (raw === null || raw === undefined) {
    return {
      state: createInitialOnboardingState(),
      outcome: OnboardingRestoreOutcome.Absent,
    };
  }
  const parsed = persistedOnboardingStateSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      state: createInitialOnboardingState(),
      outcome: OnboardingRestoreOutcome.Unreadable,
    };
  }
  const reachable =
    isPhaseReachableOnHost(parsed.data.phase, host) &&
    parsed.data.history.every((phase) => isPhaseReachableOnHost(phase, host));
  if (!reachable) {
    return {
      state: settledRunBehind(parsed.data) ?? createInitialOnboardingState(),
      outcome: OnboardingRestoreOutcome.UnreachableOnHost,
    };
  }
  const restored: OnboardingMachineState = {
    phase: parsed.data.phase,
    history: parsed.data.history,
    accountProvider: parsed.data.accountProvider,
    resuming: parsed.data.resuming,
    organizationEstablished: parsed.data.organizationEstablished,
  };
  if (!isReachableOnboardingState(restored)) {
    return {
      state: createInitialOnboardingState(),
      outcome: OnboardingRestoreOutcome.UnreachableState,
    };
  }
  return {
    state: restored,
    outcome: OnboardingRestoreOutcome.Restored,
  };
}

export function restoreOnboardingStateFromJson(
  raw: string | null | undefined,
  host: OnboardingHost
): OnboardingRestoreResult {
  if (raw === null || raw === undefined || raw.trim() === "") {
    return {
      state: createInitialOnboardingState(),
      outcome: OnboardingRestoreOutcome.Absent,
    };
  }
  try {
    return restoreOnboardingState(JSON.parse(raw), host);
  } catch {
    return {
      state: createInitialOnboardingState(),
      outcome: OnboardingRestoreOutcome.Unreadable,
    };
  }
}

function settledRunBehind(
  parsed: PersistedOnboardingState
): OnboardingMachineState | undefined {
  const resumed: OnboardingMachineState = {
    phase: parsed.phase,
    history: parsed.history,
    accountProvider: parsed.accountProvider,
    resuming: parsed.resuming,
    organizationEstablished: parsed.organizationEstablished,
  };
  if (!(parsed.resuming && isReachableOnboardingState(resumed))) {
    return;
  }
  return {
    phase: OnboardingPhase.DashboardAvailable,
    history: [],
    accountProvider: parsed.accountProvider,
    resuming: false,
    organizationEstablished: parsed.organizationEstablished,
  };
}
